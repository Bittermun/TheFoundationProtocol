import asyncio
import hashlib
import socket
import struct

import pytest

from tfp_core_v4.library_updates import receive, repair


KEY = b'r' * 32


def bound_udp():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1024 * 1024)
    sock.bind(('127.0.0.1', 0))
    sock.setblocking(False)
    return sock


async def relay(sock, target, wire, dropped, observed):
    loop = asyncio.get_running_loop()
    publisher = None
    while True:
        raw, source = await loop.sock_recvfrom(sock, 65535)
        item = wire.decode(raw)
        assert item is not None
        kind, _, number, body = item
        observed['largest'] = max(len(raw), observed['largest'])
        if source == target:
            destination = publisher
            if kind == b'A':
                page = struct.unpack_from('!H', body)[0]
                observed['pages'].add(page)
                if page and body[2] and 'final_receipt' in dropped:
                    dropped.remove('final_receipt')
                    continue
        else:
            publisher, destination = source, target
            if kind == b'M':
                observed['manifest'].add(number)
            if kind == b'D' and number == 7 and 'data' in dropped:
                dropped.remove('data')
                continue
        if destination is not None:
            await loop.sock_sendto(sock, raw, destination)


@pytest.mark.asyncio
async def test_payload_bounded_manifest_and_bitmap_receipts_survive_loss(tmp_path):
    artifact = tmp_path / 'source'
    target = tmp_path / 'result'
    # A manifest that needs fragmentation and more than one bitmap page.
    contents = hashlib.shake_256(b'multi-page repair test').digest(2_100_000)
    artifact.write_bytes(contents)
    digest = hashlib.sha3_256(contents).hexdigest()
    options = repair.RepairOptions(payload_limit=640, ack_timeout=.16)
    with bound_udp() as reserved:
        address = reserved.getsockname()
    with bound_udp() as forwarding:
        dropped = {'data', 'final_receipt'}
        observed = {'largest': 0, 'pages': set(), 'manifest': set()}
        forward = asyncio.create_task(relay(
            forwarding, address, repair.Wire(KEY, digest, options), dropped, observed,
        ))
        reader = asyncio.create_task(repair.repair_receive(
            len(contents), digest, target, tmp_path / 'checkpoints', *address, 20, KEY,
            options=options,
        ))
        try:
            await asyncio.sleep(.025)
            sender = await repair.repair_send(
                artifact, len(contents), digest, *forwarding.getsockname(), KEY,
                options=options, packet_interval=0, timeout_seconds=15,
            )
            recipient = await reader
            assert target.read_bytes() == contents
            assert len(observed['manifest']) > 1 and observed['largest'] <= 640
            assert {0, 1, 2} <= observed['pages']
            assert not dropped
            assert sender.receipt_retries >= 1 and sender.retransmitted_data_packets >= 1
            assert sender.retransmitted_data_packets < 128
            assert recipient.data_packets == (len(contents) + 511) // 512
        finally:
            reader.cancel()
            forward.cancel()
            await asyncio.gather(reader, forward, return_exceptions=True)


@pytest.mark.asyncio
async def test_repair_omits_already_verified_checkpoint_packets(tmp_path):
    artifact = tmp_path / 'source'
    destination = tmp_path / 'result'
    contents = hashlib.shake_256(b'partial repair').digest(receive.TRANSPORT_CHUNK + 200)
    artifact.write_bytes(contents)
    digest = hashlib.sha3_256(contents).hexdigest()
    checkpoint_dir = tmp_path / 'checkpoints'
    checkpoint = receive.artifact_receiver(KEY, checkpoint_dir / digest)
    native = receive.artifact_packets(artifact, KEY, redundancy=0)
    announcement = next(native)
    checkpoint.ingest_bytes(announcement)
    data = (frame for frame in native if frame.startswith(b'FD'))
    for _ in range(128):
        checkpoint.ingest_bytes(next(data))
    assert not checkpoint.is_complete()
    with bound_udp() as reserved:
        address = reserved.getsockname()
    options = repair.RepairOptions(ack_timeout=.2)
    reader = asyncio.create_task(repair.repair_receive(
        len(contents), digest, destination, checkpoint_dir, *address, 5, KEY, options=options,
    ))
    try:
        await asyncio.sleep(.035)
        sender = await repair.repair_send(
            artifact, len(contents), digest, *address, KEY, options=options, packet_interval=0,
        )
        recipient = await reader
        assert sender.cached_data_packets == recipient.cached_data_packets == 128
        assert sender.data_packets == 1
        assert destination.read_bytes() == contents
    finally:
        reader.cancel()
        await asyncio.gather(reader, return_exceptions=True)


def test_wire_binds_receipts_to_artifact_and_validates_size():
    options = repair.RepairOptions(payload_limit=640)
    recipient = repair.Wire(KEY, '0' * 64, options)
    other_artifact = repair.Wire(KEY, '1' * 64, options)
    packet = recipient.encode(b'A', b'x' * 16, 101, b'bytes')
    assert recipient.decode(packet) == (b'A', b'x' * 16, 101, b'bytes')
    assert other_artifact.decode(packet) is None
    assert recipient.decode(packet[:-1] + bytes((packet[-1] ^ 1,))) is None
    with pytest.raises(ValueError, match='payload limit'):
        recipient.encode(b'D', b'x' * 16, 0, b'x' * 641)
