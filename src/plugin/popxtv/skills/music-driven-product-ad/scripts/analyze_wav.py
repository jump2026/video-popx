#!/usr/bin/env python3
"""读一份 PCM WAV，打印 JSON 测量报告：格式、电平、首尾静音、起音点、句中停顿、能量包络、是否收得进目标时长。

宿主听不见声音，这份报告是「替耳朵量」的那一半：时长、采样率、声道、哪里开始响、哪里响完、
哪几处有明显的起音和停顿。好不好听、乐句连不连贯、结尾对不对，仍然要用户自己听。
只用 Python 3 标准库（wave、array），只读，不写任何文件。

用法：
  python3 -I analyze_wav.py <文件.wav> [--target-seconds D] [--hop-ms 10] [--rise-db 6]
                            [--min-gap-ms 60] [--pause-ms 250] [--threshold-percent 1.0] [--envelope-ms 100]

量法（都是粗测，要和演奏计划对照着看）：
  - 有声阈值：和 trim_wav_silence.py 同一条 —— max(30, 最大采样绝对值 × 百分比)，按 16 位刻度。
  - 起音点：每 --hop-ms 一格算 RMS（dBFS）；某格比它前面 50 毫秒里最低的一格高出 --rise-db 以上、
    且本身在阈值之上，就记一个起音点；两个起音点至少隔 --min-gap-ms。
    和弦里同时按下的音只会记成一个点；在长音上面轻轻加进来的音可能记不到。
  - 停顿：第一声到最后一声之间，连续低于阈值超过 --pause-ms 的空档。
  - 包络：每 --envelope-ms 一格的 dBFS，给你看能量曲线（起伏、高点、收尾）。
  - --target-seconds D：报最后一声在第几秒、离 D 还剩多少，以及整个文件是否 ≤ D。

时间都给两种写法：秒（小数）和 mm:ss.mmm（内部节奏图就用这种，精确到毫秒）。
支持 8 / 16 / 24 / 32 位整数 PCM。浮点或压缩格式的 WAV 读不了，会直接报错。
退出码：0 成功；2 文件读不了或参数不对。
"""
from __future__ import annotations

import argparse
import array
import json
import math
import os
import sys
import wave


class Fail(Exception):
    pass


def stamp(sec: float) -> str:
    ms = int(round(sec * 1000))
    return '%02d:%02d.%03d' % (ms // 60000, ms // 1000 % 60, ms % 1000)


def load(path: str):
    try:
        with wave.open(path, 'rb') as w:
            p = w.getparams()
            raw = w.readframes(p.nframes)
    except (wave.Error, EOFError) as e:
        raise Fail('%s 不是能读的整数 PCM WAV（%s）' % (path, str(e) or '文件头不完整'))
    except OSError as e:
        raise Fail('读不了 %s：%s' % (path, e))
    width = p.sampwidth
    if width == 1:
        s = array.array('h', (b - 128 for b in raw))
        full = 128.0
    elif width == 2:
        s = array.array('h')
        s.frombytes(raw[: len(raw) - len(raw) % 2])
        if sys.byteorder == 'big':
            s.byteswap()
        full = 32768.0
    elif width == 3:
        n = len(raw) // 3
        s = array.array('l', (int.from_bytes(raw[i * 3:i * 3 + 3], 'little', signed=True) for i in range(n)))
        full = 8388608.0
    elif width == 4:
        s = array.array('i')
        s.frombytes(raw[: len(raw) - len(raw) % 4])
        if sys.byteorder == 'big':
            s.byteswap()
        full = 2147483648.0
    else:
        raise Fail('不支持 %d 字节一个采样' % width)
    return p, s, full


def db(x: float, full: float) -> float:
    return round(20 * math.log10(x / full), 1) if x > 0 else -120.0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog='analyze_wav.py', description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('wav')
    ap.add_argument('--target-seconds', type=float, default=None)
    ap.add_argument('--hop-ms', type=float, default=10.0)
    ap.add_argument('--rise-db', type=float, default=6.0)
    ap.add_argument('--min-gap-ms', type=float, default=60.0)
    ap.add_argument('--pause-ms', type=float, default=250.0)
    ap.add_argument('--threshold-percent', type=float, default=1.0)
    ap.add_argument('--envelope-ms', type=float, default=100.0)
    a = ap.parse_args(argv)
    try:
        if min(a.hop_ms, a.envelope_ms) <= 0 or a.rise_db <= 0 or a.min_gap_ms < 0 or a.pause_ms < 0 or a.threshold_percent < 0:
            raise Fail('--hop-ms / --envelope-ms / --rise-db 要大于 0，其余不能是负数')
        path = os.path.abspath(a.wav)
        p, s, full = load(path)
        ch, rate = p.nchannels, p.framerate
        frames = len(s) // ch
        if frames == 0:
            raise Fail('这个 WAV 里没有采样')
        dur = frames / rate
        peak = max(abs(min(s)), abs(max(s)))
        scale16 = full / 32768.0
        threshold = max(30.0 * scale16, peak * a.threshold_percent / 100.0)

        def rms_series(step_ms: float) -> list[float]:
            step = max(1, int(round(rate * step_ms / 1000.0)))
            out = []
            for f0 in range(0, frames, step):
                seg = s[f0 * ch:min(frames, f0 + step) * ch]
                out.append(math.sqrt(sum(x * x for x in seg) / len(seg)))
            return out

        hop_s = a.hop_ms / 1000.0
        hops = rms_series(a.hop_ms)
        total_rms = math.sqrt(sum(r * r for r in hops) / len(hops))
        loud = [r > threshold for r in hops]
        first = next((i for i, v in enumerate(loud) if v), None)
        last = next((i for i in range(len(loud) - 1, -1, -1) if loud[i]), None)

        onsets = []
        pauses = []
        if first is not None and last is not None:
            back = max(1, int(round(0.05 / hop_s)))
            gap = a.min_gap_ms / 1000.0
            levels = [db(r, full) for r in hops]
            for i in range(first, last + 1):
                if not loud[i]:
                    continue
                floor = min(levels[max(0, i - back):i]) if i > 0 else -120.0
                rise = levels[i] - floor
                if rise >= a.rise_db and (i == 0 or levels[i] >= levels[i - 1]):
                    t = i * hop_s
                    if onsets and t - onsets[-1]['seconds'] < gap:
                        if rise > onsets[-1]['rise_db']:
                            onsets[-1].update({'seconds': round(t, 3), 'at': stamp(t), 'rise_db': round(rise, 1), 'level_dbfs': levels[i]})
                        continue
                    onsets.append({'seconds': round(t, 3), 'at': stamp(t), 'rise_db': round(rise, 1), 'level_dbfs': levels[i]})
            run = None
            for i in range(first, last + 1):
                if not loud[i]:
                    run = i if run is None else run
                elif run is not None:
                    if (i - run) * hop_s * 1000 >= a.pause_ms:
                        pauses.append({'from': stamp(run * hop_s), 'to': stamp(i * hop_s), 'seconds': round((i - run) * hop_s, 3)})
                    run = None

        env = [db(r, full) for r in rms_series(a.envelope_ms)]
        first_s = first * hop_s if first is not None else None
        last_s = min(dur, (last + 1) * hop_s) if last is not None else None
        report = {
            'file': path, 'bytes': os.path.getsize(path),
            'format': {'pcm_bits': p.sampwidth * 8, 'sample_rate': rate, 'channels': ch, 'frames': frames,
                       'duration_seconds': round(dur, 3), 'duration': stamp(dur)},
            'levels': {'peak_dbfs': db(peak, full), 'rms_dbfs': db(total_rms, full),
                       'silence_threshold_dbfs': db(threshold, full)},
            'silence': None if first_s is None else {
                'first_sound': stamp(first_s), 'last_sound': stamp(last_s),
                'head_seconds': round(first_s, 3), 'tail_seconds': round(dur - last_s, 3)},
            'onsets': onsets,
            'strongest_onsets': sorted(onsets, key=lambda o: -o['rise_db'])[:8],
            'pauses': pauses,
            'envelope': {'step_ms': a.envelope_ms, 'dbfs': env},
        }
        if first_s is None:
            report['warning'] = '整段都在阈值以下，当成全静音'
        if a.target_seconds is not None:
            report['target'] = {
                'target_seconds': a.target_seconds,
                'file_fits': dur <= a.target_seconds + 1e-6,
                'last_sound_seconds': None if last_s is None else round(last_s, 3),
                'room_after_last_sound': None if last_s is None else round(a.target_seconds - last_s, 3),
            }
        print(json.dumps(report, ensure_ascii=False, indent=1))
        return 0
    except Fail as e:
        print('错误：' + str(e), file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
