"""Compare full and delta delivery through the library packet decoder."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import random
from tempfile import TemporaryDirectory

from tfp_core_v4.library_updates.manifest import MAX_ARCHIVE, MAX_ARTIFACT, file_digest
from tfp_core_v4.library_updates.receive import (
    artifact_packets,
    artifact_receiver,
    ingest_artifact_datagram,
)
from tfp_core_v4.zim_sync import ZimDeltaEngine


FIXTURES = Path(__file__).resolve().parents[1] / 'tests' / 'fixtures' / 'library_update'
REPLAY_KEY = hashlib.sha256(b'TFP library packet comparison').digest()


def replay(packets: list[bytes], *, size: int, digest: str, seed: int, loss: float, rounds: int):
    receiver = artifact_receiver(REPLAY_KEY)
    rng = random.Random(seed)
    offered = forwarded = 0
    for _ in range(rounds):
        for packet in packets:
            offered += len(packet)
            if rng.random() < loss:
                continue
            forwarded += len(packet)
            ingest_artifact_datagram(receiver, packet, size, digest, REPLAY_KEY)
            if receiver.is_complete():
                received = receiver.assemble()
                if len(received) != size or hashlib.sha3_256(received).hexdigest() != digest:
                    raise ValueError('Replayed artifact does not match its expected digest')
                return received, offered, forwarded
    return None, offered, forwarded


def compare_delivery(base: Path, target: Path, *, seeds: list[int], loss: float, rounds: int) -> dict:
    if not 0 <= loss <= 1 or not 1 <= rounds <= 20:
        raise ValueError('Loss must be between 0 and 1 and rounds between 1 and 20')
    if not seeds or len(set(seeds)) != len(seeds):
        raise ValueError('Supply distinct paired seeds')
    target_size = target.stat().st_size
    if not 0 < base.stat().st_size <= MAX_ARCHIVE or not 0 < target_size <= MAX_ARTIFACT:
        raise ValueError('The base and full target must fit the library archive and artifact limits')

    base_digest = file_digest(base)
    target_digest = file_digest(target)
    engine = ZimDeltaEngine()
    arms = {}
    with TemporaryDirectory(prefix='tfp-library-packet-comparison-') as work:
        directory = Path(work)
        patch = directory / 'delta.tfp'
        engine.create_patch(base, target, patch)
        for name, artifact in (('full', target), ('cdc_delta', patch)):
            size = artifact.stat().st_size
            artifact_digest = file_digest(artifact)
            packets = list(artifact_packets(artifact, REPLAY_KEY))
            trials = []
            for index, seed in enumerate(seeds):
                received, offered, forwarded = replay(
                    packets, size=size, digest=artifact_digest, seed=seed, loss=loss, rounds=rounds,
                )
                if received is not None and name == 'cdc_delta':
                    stored = directory / f'patch-{index}.tfp'
                    reconstructed = directory / f'target-{index}.zim'
                    stored.write_bytes(received)
                    engine.apply_patch(base, stored, reconstructed)
                    if file_digest(reconstructed) != target_digest:
                        raise ValueError('The received delta did not reconstruct the target archive')
                elif received is not None and artifact_digest != target_digest:
                    raise ValueError('The full archive changed during the comparison')
                trials.append({
                    'seed': seed,
                    'target_verified': received is not None,
                    'offered_bytes_until_completion_or_limit': offered,
                    'forwarded_bytes_until_completion_or_limit': forwarded,
                })
            arms[name] = {
                'artifact_bytes': size,
                'artifact_sha3': artifact_digest,
                'configured_datagram_payload_bytes': rounds * sum(map(len, packets)),
                'attempts': len(trials),
                'target_verified': sum(trial['target_verified'] for trial in trials),
                'trials': trials,
            }
    if file_digest(base) != base_digest or file_digest(target) != target_digest:
        raise ValueError('The source archives changed during the comparison')
    return {
        'format': 'tfp.library-packet-comparison/1',
        'boundary': 'simulated_loss_through_verified_archive_digest',
        'byte_unit': 'datagram_payload_bytes',
        'loss_model': 'independent_per_datagram_with_paired_seeds',
        'loss_rate': loss,
        'rounds': rounds,
        'base_sha3': base_digest,
        'target_sha3': target_digest,
        'target_bytes': target_size,
        'arms': arms,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', type=Path, default=FIXTURES / 'base.zim')
    parser.add_argument('--target', type=Path, default=FIXTURES / 'target.zim')
    parser.add_argument('--seed', type=int, action='append', help='Repeat for paired runs in each arm')
    parser.add_argument('--loss', type=float, default=.30)
    parser.add_argument('--rounds', type=int, default=3)
    args = parser.parse_args(argv)
    try:
        result = compare_delivery(args.base, args.target, seeds=args.seed or [104, 239, 617],
                                  loss=args.loss, rounds=args.rounds)
    except (OSError, ValueError) as exc:
        parser.exit(1, f'{exc}\n')
    print(json.dumps(result, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
