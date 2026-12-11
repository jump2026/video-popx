#!/usr/bin/env python3
"""从一份 WAV 里去掉开头和结尾多出来的静音，另存成新文件；原文件一个字节不动。

只用 Python 3 标准库（wave、array）。只收未压缩的 16 位 PCM WAV（Zen Piano 导出的就是这种）。

用法：
  python3 -I trim_wav_silence.py <原WAV> <新WAV> [--window-ms 100] [--threshold-percent 1.0]
                                  [--keep-before 0.25] [--keep-after 1.5] [--target-seconds D]

怎么判「有声」：
  把整段切成 --window-ms 毫秒一格，每格算所有声道合起来的 RMS（16 位整数刻度）。
  阈值 = max(30, 全文件最大采样绝对值 × --threshold-percent / 100)。RMS 超过阈值的格就算有声。
  从第一个有声格往前多留 --keep-before 秒、最后一个有声格结束后多留 --keep-after 秒，其余裁掉。
  用之前先听 / 看一眼安静的结尾：很轻的尾音衰减可能低于阈值，那就调小 --threshold-percent 或调大 --keep-after。

--target-seconds D：
  裁完比 D 短 → 在结尾补静音补到正好 D 秒（按采样数算）。
  裁完比 D 长 → 拒绝，什么都不写：别为了凑时长切掉还在响的结尾，回去改演奏。

保护原件：
  新旧路径相同、或新文件已存在 → 拒绝。新文件只新建，不覆盖。

成功时打印一行：原长 → 新长、阈值、输出的绝对路径。
退出码：0 成功；2 参数不对、文件读不了、不是 16 位 PCM、全是静音、输出已存在、或超过目标时长。
"""
from __future__ import annotations

import argparse
import array
import math
import os
import sys
import wave


class Fail(Exception):
    pass


def read_pcm16(path: str):
    """返回 (wave 参数, 交错存放的 16 位采样)"""
    try:
        with wave.open(path, 'rb') as w:
            params = w.getparams()
            if params.sampwidth != 2:
                raise Fail('%s 是 %d 位采样；这个脚本只收 16 位 PCM' % (path, params.sampwidth * 8))
            raw = w.readframes(params.nframes)
    except (wave.Error, EOFError) as e:
        raise Fail('%s 不是能读的 PCM WAV（%s）。压缩格式或浮点 WAV 不收' % (path, str(e) or '文件头不完整'))
    except OSError as e:
        raise Fail('读不了 %s：%s' % (path, e))
    samples = array.array('h')
    samples.frombytes(raw[: len(raw) - len(raw) % 2])
    if sys.byteorder == 'big':
        samples.byteswap()
    return params, samples


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog='trim_wav_silence.py', description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('src', help='原 WAV（不会被改动）')
    ap.add_argument('dst', help='新 WAV（必须是还不存在的路径）')
    ap.add_argument('--window-ms', type=float, default=100.0)
    ap.add_argument('--threshold-percent', type=float, default=1.0)
    ap.add_argument('--keep-before', type=float, default=0.25)
    ap.add_argument('--keep-after', type=float, default=1.5)
    ap.add_argument('--target-seconds', type=float, default=None)
    a = ap.parse_args(argv)
    try:
        if a.window_ms <= 0 or a.threshold_percent < 0 or a.keep_before < 0 or a.keep_after < 0:
            raise Fail('--window-ms 要大于 0，其余几个不能是负数')
        if a.target_seconds is not None and a.target_seconds <= 0:
            raise Fail('--target-seconds 要大于 0')
        src, dst = os.path.abspath(a.src), os.path.abspath(a.dst)
        if not os.path.isfile(src):
            raise Fail('找不到原文件：' + src)
        if src == dst or (os.path.exists(dst) and os.path.samefile(src, dst)):
            raise Fail('新文件和原文件是同一个路径；原下载要留着，换一个新路径')
        if os.path.exists(dst):
            raise Fail('新文件已经存在，不覆盖：' + dst)

        params, s = read_pcm16(src)
        ch, rate = params.nchannels, params.framerate
        frames = len(s) // ch
        if frames == 0:
            raise Fail('这个 WAV 里没有采样')
        peak = max(abs(min(s)), abs(max(s)))
        threshold = max(30.0, peak * a.threshold_percent / 100.0)
        win = max(1, int(round(rate * a.window_ms / 1000.0)))
        first = last = None
        for i, f0 in enumerate(range(0, frames, win)):
            f1 = min(frames, f0 + win)
            seg = s[f0 * ch:f1 * ch]
            rms = math.sqrt(sum(x * x for x in seg) / len(seg))
            if rms > threshold:
                if first is None:
                    first = f0
                last = f1
        if first is None or last is None:
            raise Fail('整段都在阈值 %.1f 以下（峰值 %d），当成全静音，不处理' % (threshold, peak))

        keep0 = max(0, first - int(round(a.keep_before * rate)))
        keep1 = min(frames, last + int(round(a.keep_after * rate)))
        out = s[keep0 * ch:keep1 * ch]
        new_frames = keep1 - keep0
        if a.target_seconds is not None:
            target = int(round(a.target_seconds * rate))
            if new_frames > target:
                raise Fail('裁完还有 %.3f 秒，比目标 %.3f 秒长。不切结尾：回去把演奏改短（乐句和尾音衰减都要落在目标时长里）'
                           % (new_frames / rate, a.target_seconds))
            out.extend(array.array('h', bytes(2 * ch * (target - new_frames))))
            new_frames = target

        if sys.byteorder == 'big':
            out.byteswap()
        try:
            with open(dst, 'xb') as f, wave.open(f, 'wb') as w:
                w.setnchannels(ch)
                w.setsampwidth(2)
                w.setframerate(rate)
                w.writeframes(out.tobytes())
        except FileExistsError:
            raise Fail('新文件已经存在，不覆盖：' + dst)
        except OSError as e:
            raise Fail('写不了 %s：%s' % (dst, e))
        print('原长 %.3f 秒 → 新长 %.3f 秒；阈值 %.1f（峰值 %d）；输出 %s' % (frames / rate, new_frames / rate, threshold, peak, dst))
        return 0
    except Fail as e:
        print('错误：' + str(e), file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
