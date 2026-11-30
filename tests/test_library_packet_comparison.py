"""Reproduce comparable packet counts through the library decoder."""

from pathlib import Path

import pytest

from scripts.compare_library_packet_delivery import compare_delivery


@pytest.mark.parametrize('loss, completed', [(0.0, 1), (1.0, 0)])
def test_full_and_delta_compete_at_the_same_completion_boundary(tmp_path: Path, loss, completed):
    content = b'a' * 60_000 + b'b' * 60_000
    base, target = tmp_path / 'base.zim', tmp_path / 'target.zim'
    base.write_bytes(content)
    target.write_bytes(content[:100_000] + b'c' + content[100_001:])
    report = compare_delivery(base, target, seeds=[104], loss=loss, rounds=1)
    full, delta = report['arms']['full'], report['arms']['cdc_delta']
    assert full['target_verified'] == delta['target_verified'] == completed
    assert full['artifact_bytes'] == report['target_bytes'] == target.stat().st_size
    assert full['artifact_sha3'] == report['target_sha3']
    assert delta['artifact_sha3'] != full['artifact_sha3']
    for arm in (full, delta):
        trial, = arm['trials']
        assert trial['seed'] == 104
        assert arm['attempts'] == 1
        assert trial['forwarded_bytes_until_completion_or_limit'] <= trial['offered_bytes_until_completion_or_limit']
        assert trial['offered_bytes_until_completion_or_limit'] <= arm['configured_datagram_payload_bytes']
        if completed == 0:
            assert trial['forwarded_bytes_until_completion_or_limit'] == 0
            assert trial['offered_bytes_until_completion_or_limit'] == arm['configured_datagram_payload_bytes']
