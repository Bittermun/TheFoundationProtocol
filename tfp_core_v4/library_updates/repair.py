"""Paced, authenticated UDP repair for a known two-way library link."""

import asyncio
from dataclasses import dataclass
import hmac
import math
from pathlib import Path
import secrets
import socket
import struct

from tfp_client.lib.media.fountain_streamer import (
    AntiPollutionError, MediaDropletPacket, deserialize_manifest_packet,
)
from tfp_core_v4.zim_sync import check_output

from .receive import (
    SYMBOL_SIZE, TRANSPORT_CHUNK, artifact_packets, artifact_receiver, matches,
    persist_artifact, validate_transport,
)


_HEADER = struct.Struct("!3sc16sH")
_U16 = struct.Struct("!H")
_MAGIC = b"LR1"
_TAG_SIZE = 16
_OVERHEAD = _HEADER.size + _TAG_SIZE
_MAX_MANIFEST = 65536
_PAGE_BITS = 4096


@dataclass(frozen=True)
class RepairOptions:
    payload_limit: int = 1200
    ack_timeout: float = .5
    ack_attempts: int = 4

    def __post_init__(self):
        if type(self.payload_limit) is not int or not 640 <= self.payload_limit <= 1200:
            raise ValueError("Repair payload limit must be between 640 and 1200 bytes")
        if not math.isfinite(self.ack_timeout) or not .05 <= self.ack_timeout <= 30:
            raise ValueError("Repair acknowledgment timeout must be between .05 and 30 seconds")
        if type(self.ack_attempts) is not int or not 1 <= self.ack_attempts <= 8:
            raise ValueError("Supply 1 to 8 acknowledgment attempts")

    @property
    def manifest_width(self):
        return self.payload_limit - _OVERHEAD - _U16.size


@dataclass
class RepairStats:
    wire_bytes: int = 0
    received_wire_bytes: int = 0
    max_payload: int = 0
    data_packets: int = 0
    retransmitted_data_packets: int = 0
    receipt_retries: int = 0
    manifest_fragments: int = 0
    cached_data_packets: int = 0


class Wire:
    def __init__(self, key, digest, options):
        self.key = key
        self.binding = bytes.fromhex(digest)
        self.options = options

    def _tag(self, raw):
        return hmac.digest(self.key, self.binding + raw, "sha256")[:_TAG_SIZE]

    def encode(self, kind, session, number, body=b""):
        raw = _HEADER.pack(_MAGIC, kind, session, number) + body
        if len(raw) + _TAG_SIZE > self.options.payload_limit:
            raise ValueError("Repair datagram exceeds the configured payload limit")
        return raw + self._tag(raw)

    def decode(self, raw):
        if not _OVERHEAD <= len(raw) <= self.options.payload_limit:
            return None
        message, tag = raw[:-_TAG_SIZE], raw[-_TAG_SIZE:]
        magic, kind, session, number = _HEADER.unpack_from(message)
        if magic != _MAGIC or not hmac.compare_digest(self._tag(message), tag):
            return None
        return kind, session, number, message[_HEADER.size:]


def _bitmap(seen, start, count):
    bits = bytearray((count + 7) // 8)
    for i in range(count):
        if start + i in seen:
            bits[i // 8] |= 1 << (i % 8)
    return bytes(bits)


def _indices(bits, start, count):
    return {start + i for i in range(count) if bits[i // 8] & (1 << (i % 8))}


def _pages(count):
    return {page: (start, min(_PAGE_BITS, count - start))
            for page, start in enumerate(range(0, count, _PAGE_BITS), 1)}


def _chunk_sizes(size):
    return [min(TRANSPORT_CHUNK, size - start) for start in range(0, size, TRANSPORT_CHUNK)]


def _systematic_packets(source, size, digest, key):
    stream = artifact_packets(source, key, redundancy=0)
    announcement = next(stream, b"")
    manifest = deserialize_manifest_packet(announcement, secret_key=key, verify_tag=True)
    if not matches(manifest, size, digest) or manifest.chunk_sizes != _chunk_sizes(size):
        raise ValueError("Source changed from the signed repair descriptor")
    packets = [packet for packet in stream if packet.startswith(b"FD")]
    if len(packets) != math.ceil(size / SYMBOL_SIZE) or len(announcement) > _MAX_MANIFEST:
        raise ValueError("Unexpected systematic packet stream")
    return announcement, packets


async def _transmit(sock, peer, packet, stats):
    await asyncio.get_running_loop().sock_sendto(sock, packet, peer)
    stats.wire_bytes += len(packet)
    stats.max_payload = max(stats.max_payload, len(packet))


async def _receipts(sock, peer, wire, session, number, pages, stats):
    """Collect the requested pages. A missing receipt retries its poll before its data."""
    loop = asyncio.get_running_loop()
    answers = {}
    for attempt in range(wire.options.ack_attempts):
        missing = pages.keys() - answers.keys()
        if attempt:
            stats.receipt_retries += len(missing)
        for page in sorted(missing):
            query = wire.encode(b"Q", session, number, _U16.pack(page))
            await _transmit(sock, peer, query, stats)
        try:
            async with asyncio.timeout(wire.options.ack_timeout):
                while answers.keys() != pages.keys():
                    raw, sender = await loop.sock_recvfrom(sock, 65535)
                    stats.received_wire_bytes += len(raw)
                    item = wire.decode(raw) if sender == peer else None
                    if item is None or item[:3] != (b"A", session, number):
                        continue
                    body = item[3]
                    if len(body) < 3:
                        continue
                    page = _U16.unpack_from(body)[0]
                    if page not in pages or body[2] > 1:
                        continue
                    start, count = pages[page]
                    if len(body) == 3 + (count + 7) // 8:
                        answers[page] = (_indices(body[3:], start, count), bool(body[2]))
            break
        except TimeoutError:
            continue
    return answers


async def repair_send(source: Path, size: int, digest: str, host: str, port: int, key: bytes, *,
                      options=RepairOptions(), rounds: int = 10, packet_interval: float = .002,
                      timeout_seconds: float = 60) -> RepairStats:
    validate_transport(size, digest, key)
    if (type(rounds) is not int or not 1 <= rounds <= 20
            or not math.isfinite(timeout_seconds) or timeout_seconds <= 0
            or not math.isfinite(packet_interval) or packet_interval < 0):
        raise ValueError("Invalid repair sender pacing or deadline")
    wire = Wire(key, digest, options)
    announcement, native = await asyncio.to_thread(_systematic_packets, source, size, digest, key)
    peer = (await asyncio.to_thread(socket.gethostbyname, host), port)
    session = secrets.token_bytes(16)
    width = options.manifest_width
    fragments = [announcement[start:start + width] for start in range(0, len(announcement), width)]
    stats = RepairStats(manifest_fragments=len(fragments))
    data = [wire.encode(b"D", session, i, packet) for i, packet in enumerate(native)]
    all_pages = _pages(len(data))

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setblocking(False)
        async with asyncio.timeout(timeout_seconds):
            fragment_missing = set(range(len(fragments)))
            for turn in range(1, rounds + 1):
                for i in sorted(fragment_missing):
                    body = _U16.pack(len(fragments)) + fragments[i]
                    await _transmit(sock, peer, wire.encode(b"M", session, i, body), stats)
                    if packet_interval:
                        await asyncio.sleep(packet_interval)
                reply = await _receipts(sock, peer, wire, session, turn, {0: (0, len(fragments))}, stats)
                if 0 in reply:
                    acknowledged, has_cache = reply[0]
                    fragment_missing -= acknowledged
                    if not fragment_missing:
                        break
            else:
                raise TimeoutError("Repair manifest acknowledgment missing; check payload limits and the return link")

            missing = set(range(len(data)))
            published = False
            if has_cache:
                cache = await _receipts(sock, peer, wire, session, 100, all_pages, stats)
                for known, complete in cache.values():
                    missing -= known
                    published |= complete
                stats.cached_data_packets = len(data) - len(missing)
            previously_sent = set()
            for turn in range(101, 101 + rounds):
                if published:
                    await _transmit(sock, peer, wire.encode(b"F", session, 0), stats)
                    return stats
                requested_pages = {i // _PAGE_BITS + 1 for i in missing}
                for i in sorted(missing):
                    await _transmit(sock, peer, data[i], stats)
                    stats.data_packets += 1
                    stats.retransmitted_data_packets += i in previously_sent
                    previously_sent.add(i)
                    if packet_interval:
                        await asyncio.sleep(packet_interval)
                    elif stats.data_packets % 32 == 0:
                        await asyncio.sleep(0)
                if not requested_pages:
                    requested_pages = {1}
                replies = await _receipts(sock, peer, wire, session, turn,
                                          {i: all_pages[i] for i in requested_pages}, stats)
                for known, complete in replies.values():
                    missing -= known
                    published |= complete
            if published:
                await _transmit(sock, peer, wire.encode(b"F", session, 0), stats)
                return stats
            raise TimeoutError(f"Repair did not confirm the verified artifact; {len(missing)} packets still unconfirmed")


def _native_packet_matches(raw, i, sizes, native_session, key):
    try:
        packet = MediaDropletPacket.from_bytes(raw, secret_key=key, verify_tag=True)
    except (ValueError, AntiPollutionError):
        return False
    chunk, seed = divmod(i, TRANSPORT_CHUNK // SYMBOL_SIZE)
    return (packet.chunk_index == chunk and packet.session_id == native_session
            and packet.seed == seed and packet.orig_len == sizes[chunk]
            and packet.k == math.ceil(sizes[chunk] / SYMBOL_SIZE)
            and packet.symbol_size == SYMBOL_SIZE and seed < packet.k)


async def repair_receive(size: int, digest: str, destination: Path, checkpoint_dir: Path,
                         host: str, port: int, timeout_seconds: float, key: bytes, *,
                         options=RepairOptions()) -> RepairStats:
    validate_transport(size, digest, key)
    if not math.isfinite(timeout_seconds) or timeout_seconds <= 0:
        raise ValueError("Invalid repair receiver deadline")
    check_output(destination)
    wire = Wire(key, digest, options)
    decoder = artifact_receiver(key, checkpoint_dir / digest)
    if not matches(decoder.latest_manifest, size, digest):
        decoder.reset()
    sizes = _chunk_sizes(size)
    count = math.ceil(size / SYMBOL_SIZE)
    pages = _pages(count)
    seen, fragments = set(), {}
    peer = session = frag_count = native_session = None
    stats = RepairStats()
    written = False
    loop = asyncio.get_running_loop()

    async def publish_if_complete(lifetime):
        nonlocal written
        if len(seen) == count and not written:
            if not decoder.is_complete():
                raise ValueError('Repair packet set did not reconstruct the artifact')
            # Complete the verified disk write even if the link deadline is imminent.
            lifetime.reschedule(None)
            await persist_artifact(decoder, destination, size, digest)
            written = True
            # A lost final acknowledgment can be requested again after publication.
            lifetime.reschedule(loop.time() + options.ack_timeout * options.ack_attempts + .1)

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1024 * 1024)
        sock.setblocking(False)
        sock.bind((host, port))
        try:
            async with asyncio.timeout(timeout_seconds) as lifetime:
                while True:
                    raw, sender = await loop.sock_recvfrom(sock, 65535)
                    stats.received_wire_bytes += len(raw)
                    item = wire.decode(raw)
                    if item is None:
                        continue
                    kind, candidate, number, body = item
                    if peer is not None and (peer, session) != (sender, candidate):
                        continue
                    if kind == b"M" and native_session is None and len(body) > _U16.size:
                        declared = _U16.unpack_from(body)[0]
                        piece = body[_U16.size:]
                        width = options.manifest_width
                        if (not 0 <= number < declared <= math.ceil(_MAX_MANIFEST / width)
                                or (number < declared - 1 and len(piece) != width)
                                or (frag_count is not None and frag_count != declared)):
                            continue
                        peer, session, frag_count = sender, candidate, declared
                        fragments.setdefault(number, piece)
                        if len(fragments) == frag_count:
                            announcement = b"".join(fragments[i] for i in range(frag_count))
                            try:
                                manifest = deserialize_manifest_packet(announcement, secret_key=key, verify_tag=True)
                            except (ValueError, AntiPollutionError, KeyError, TypeError):
                                manifest = None
                            if (len(announcement) > _MAX_MANIFEST or not matches(manifest, size, digest)
                                    or manifest.chunk_sizes != sizes):
                                peer = session = frag_count = None
                                fragments.clear()
                                continue
                            decoder.ingest_bytes(announcement)
                            native_session = decoder.derive_session_id(manifest)
                            chunks = decoder.reconstructed_chunks_by_session.get(native_session, {})
                            for chunk in chunks:
                                start = chunk * (TRANSPORT_CHUNK // SYMBOL_SIZE)
                                seen.update(range(start, start + math.ceil(sizes[chunk] / SYMBOL_SIZE)))
                            stats.cached_data_packets = len(seen)
                            stats.manifest_fragments = frag_count
                            await publish_if_complete(lifetime)
                    elif kind == b"D" and native_session is not None and number < count and number not in seen:
                        if _native_packet_matches(body, number, sizes, native_session, key):
                            decoder.ingest_bytes(body)
                            seen.add(number)
                            stats.data_packets += 1
                            await publish_if_complete(lifetime)
                    elif kind == b"Q" and peer is not None and len(body) == _U16.size:
                        page = _U16.unpack(body)[0]
                        if page == 0:
                            bits = _bitmap(fragments, 0, frag_count)
                            flag = bool(stats.cached_data_packets)
                        elif page in pages and native_session is not None:
                            start, length = pages[page]
                            bits = _bitmap(seen, start, length)
                            flag = written
                        else:
                            continue
                        ack = _U16.pack(page) + bytes((flag,)) + bits
                        await _transmit(sock, peer, wire.encode(b"A", session, number, ack), stats)
                    elif kind == b"F" and written and not body:
                        return stats
        except TimeoutError as exc:
            if written:
                return stats
            if native_session is None:
                raise TimeoutError(f'Repair timed out before authenticating the manifest for {destination.name}') from exc
            raise TimeoutError(f"Repair timed out receiving {destination.name}; "
                               f"{len(seen)}/{count} packets verified, reuse the checkpoint directory") from exc
