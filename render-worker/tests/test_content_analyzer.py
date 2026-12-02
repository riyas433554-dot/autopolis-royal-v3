import numpy as np

from content_analyzer import analyze_frame_sequence


def frame(color, shift=0):
    image = np.zeros((112, 64, 3), dtype=np.uint8)
    image[:] = color
    x = max(0, min(56, shift))
    image[25:70, x:x + 8] = (255, 255, 255)
    return image


def test_scene_detector_finds_four_distinct_histogram_scenes():
    frames = []
    colors = [(20, 30, 80), (30, 150, 170), (190, 80, 40), (40, 150, 60)]
    for color in colors:
        frames.extend([frame(color, x) for x in (0, 4, 8, 12)])
    metrics = analyze_frame_sequence(frames, sample_rate=2)
    assert metrics["sceneCount"] >= 4


def test_motion_metric_detects_moving_subject():
    frames = [frame((30, 40, 60), shift) for shift in (0, 8, 16, 24, 32, 40)]
    metrics = analyze_frame_sequence(frames, sample_rate=2)
    assert metrics["motionScore"] > 0.004


def test_frozen_sequence_reports_long_frozen_segment():
    frozen = frame((40, 60, 80), 10)
    metrics = analyze_frame_sequence([frozen.copy() for _ in range(12)], sample_rate=2)
    assert metrics["motionScore"] == 0
    assert metrics["maxFrozenSeconds"] >= 5


def test_black_sequence_is_detected():
    black = np.zeros((112, 64, 3), dtype=np.uint8)
    metrics = analyze_frame_sequence([black.copy() for _ in range(8)], sample_rate=2)
    assert metrics["blackFramePct"] == 100
