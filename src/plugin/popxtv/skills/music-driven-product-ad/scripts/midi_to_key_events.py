#!/usr/bin/env python3
"""把一份标准 MIDI 文件（.mid）解析成按键事件 JSON，照着它在 Zen Piano 的网页键盘上弹。

只用 Python 3 标准库，MIDI 自己解析。它不发声、不播放、不生成任何给站点导入的文件 ——
产出只是一张「哪个音、第几毫秒按下、按多久、多大力度、对应键盘上哪个键」的表。
做好这张表不等于弹过、录过：站点上的演奏和导出的 WAV 另要验。

两个子命令：

  info  <曲子.mid>
      读一遍，打印 JSON 概况：格式、音轨、每四分音符 tick 数、速度（起始值、变化次数、最快最慢）、
      拍号、总时长、音符数、最低 / 最高音、超出键盘音域的音、延音踏板消息条数、文件 SHA-256。

  build <曲子.mid> --output <新文件.json> [选项]
      按选项截取、变速、移调，写出事件文件；成功时在标准输出打印一段 JSON 报告（输出的绝对路径 + metadata）。
      输出文件只新建：已存在就报错退出，不覆盖。

build 的选项（处理顺序就是下面的顺序）：
  --bpm Q            不用文件里的速度表，整首按每分钟 Q 个四分音符算（速度单位一律是四分音符/分钟：
                     3/4 拍每分钟 80 小节 = 240）。不给就照文件自己的速度表（含中途变速）。
  --sections A-B,... 按源谱的四分音符拍数取若干段，依次接起来（把反复段按谱写开时用；区间对谱自己定）。
                     除最后一段外，每段里拖过段尾的音在段尾截断。不给 = 整首原样。
  --start SEC        从第几秒开始取（按上一步得到的时间线、变速之前的秒数）。默认 0。
                     开始时刻还在响的音会带进来，从 0 开始、只算剩下的时值。
  --seconds SEC      取多长（变速之后的秒数）——它只是「起音落在这个窗口里」的范围，
                     不会自动写出终止式，也不保证演奏出来正好这么长。不给 = 取到结尾。
  --speed X          变速倍数，>1 更快；起点和时值一起缩放。默认 1。
  --tail natural|clip  只在给了 --seconds 时有用。natural（默认）保留最后几个音的完整时值，可能比窗口略长；
                     clip 把所有音截在窗口末尾，可能把乐句硬切。试听优先 natural。
  --transpose N      整体移 N 个半音（用户要求才用）。默认 0。
  --range-policy keep|error|octave
                     超出键盘音域的音怎么办。keep（默认）：原样保留、key 记 null、在报告里列出 ——
                     不等于允许弹的时候丢掉它们；error：有一个就报错退出；
                     octave：只把出界的音按八度挪进来并报告挪了几个，这算改编，要向用户说明。
  --low C2 --high C7 键盘音域，默认 C2–C7（Zen Piano 的 61 键，MIDI 36–96）。
  --title / --source-url / --license  原样写进 metadata，让出处和许可跟着文件走
                     （CC BY-SA 的曲子必须带上署名和许可）。

输出文件的形状：
  {
    "metadata": {title, source_file, source_sha256, source_url, license, scope(whole|excerpt),
                 sections_quarters, window{start_seconds, seconds, tail}, speed, transpose,
                 quarter_bpm(起始速度×speed), tempo_changes, keyboard_range, range_policy,
                 out_of_range_before_shift[{note, count}], octave_shifted, same_key_overlaps,
                 same_key_overlap_examples, pedal, note_count, last_release_seconds},
    "time_unit": "milliseconds",
    "notes": [{note:"C4", midi:60, timestamp:毫秒整数, duration:毫秒整数, velocity:0–1,
               key:"t", shift:false, track:1, channel:0}, ...]   按 timestamp、音高排序
  }
  key 是 Zen Piano 键盘上的字符：白键是数字行和字母小写，黑键是 Shift 出来的那个字符（shift=true）。
  这张键位表 2026-10-12 从站点页面核过；站点改版以实测为准，长曲之前先拿一小段验。
  same_key_overlaps：同一个音前一次还没松、后一次又按下的次数 —— 一个键按不了两遍，
  要在编配里改（缩短前一个音或改声部），不要悄悄丢掉。
  源文件里的延音踏板（CC64）只计数、不并进时值：这里的时值不代表原曲的踏板和表情。

退出码：0 成功；2 参数不对、文件读不了、MIDI 解析失败、输出已存在、或 --range-policy error 遇到出界音。
"""
from __future__ import annotations

import argparse
import bisect
import hashlib
import json
import os
import re
import sys

NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
NATURALS = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}

# Zen Piano 键位（C2–C7）：白键依次是这 36 个字符；黑键 = 按住 Shift 再按它左边那个白键，出来的字符见 SHIFTED
WHITE_KEYS = '1234567890qwertyuiopasdfghjklzxcvbnm'
SHIFTED = {'1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&', '8': '*', '9': '(', '0': ')'}
WHITE_PCS = {0, 2, 4, 5, 7, 9, 11}


class Fail(Exception):
    """要以退出码 2 结束的错误"""


def note_name(midi: int) -> str:
    return NOTE_NAMES[midi % 12] + str(midi // 12 - 1)


def parse_note_name(s: str) -> int:
    """C4 = 60；F#3、Bb4、Cb4（= B3）、B#3（= C4）都认"""
    m = re.fullmatch(r'([A-Ga-g])([#b]?)(-?\d+)', s.strip())
    if not m:
        raise Fail('认不出音名：' + s + '（写成 C2、F#3、Bb4 这样）')
    pc = NATURALS[m.group(1).upper()] + {'#': 1, 'b': -1, '': 0}[m.group(2)]
    return pc + (int(m.group(3)) + 1) * 12


def build_key_map() -> dict[int, tuple[str, bool]]:
    """MIDI 音高 → (键盘字符, 要不要 Shift)，只覆盖 C2–C7"""
    out: dict[int, tuple[str, bool]] = {}
    white = [m for m in range(36, 97) if m % 12 in WHITE_PCS]
    for m, ch in zip(white, WHITE_KEYS):
        out[m] = (ch, False)
        if m + 1 <= 96 and (m + 1) % 12 not in WHITE_PCS:
            out[m + 1] = (SHIFTED.get(ch, ch.upper()), True)
    return out


KEY_MAP = build_key_map()


# ── MIDI 解析 ──────────────────────────────────────────────

def read_vlq(data: bytes, pos: int, end: int) -> tuple[int, int]:
    value = 0
    for _ in range(4):
        if pos >= end:
            raise Fail('MIDI 在第 %d 字节处截断（读变长数时）' % pos)
        b = data[pos]
        pos += 1
        value = (value << 7) | (b & 0x7F)
        if not b & 0x80:
            return value, pos
    raise Fail('MIDI 第 %d 字节附近的变长数超过 4 字节' % pos)


def parse_midi(path: str) -> dict:
    try:
        with open(path, 'rb') as f:
            data = f.read()
    except OSError as e:
        raise Fail('读不了 ' + path + '：' + str(e))
    if data[:4] != b'MThd' or len(data) < 14:
        raise Fail(path + ' 不是标准 MIDI 文件（开头不是 MThd）')
    hlen = int.from_bytes(data[4:8], 'big')
    fmt = int.from_bytes(data[8:10], 'big')
    ntrks = int.from_bytes(data[10:12], 'big')
    division = int.from_bytes(data[12:14], 'big')
    if division & 0x8000:
        raise Fail('这份 MIDI 用的是 SMPTE 时间码计时，不支持；找一份按四分音符计时的版本')
    if division == 0:
        raise Fail('MIDI 头里每四分音符 tick 数是 0')
    if fmt == 2:
        raise Fail('格式 2 的 MIDI（几条互相独立的序列）不支持')
    tpq = division
    pos = 8 + hlen
    tempos: list[tuple[int, int]] = []
    timesigs: list[tuple[int, str]] = []
    notes: list[dict] = []
    pedal = 0
    programs: set[int] = set()
    track_names: list[str] = []
    unterminated = 0
    orphan_offs = 0
    track_index = 0
    while pos + 8 <= len(data):
        cid = data[pos:pos + 4]
        clen = int.from_bytes(data[pos + 4:pos + 8], 'big')
        start, end = pos + 8, pos + 8 + clen
        pos = end
        if cid != b'MTrk':
            continue
        if end > len(data):
            raise Fail('第 %d 条音轨比文件还长，文件不完整' % (track_index + 1))
        p, tick, status = start, 0, None
        name = ''
        open_notes: dict[tuple[int, int], list[tuple[int, int]]] = {}
        while p < end:
            delta, p = read_vlq(data, p, end)
            tick += delta
            if p >= end:
                raise Fail('第 %d 条音轨在第 %d 字节处截断' % (track_index + 1, p))
            b = data[p]
            if b == 0xFF:
                if p + 2 > end:
                    raise Fail('第 %d 条音轨的 meta 事件不完整' % (track_index + 1))
                mtype = data[p + 1]
                length, p = read_vlq(data, p + 2, end)
                payload = data[p:p + length]
                p += length
                status = None
                if mtype == 0x2F:
                    break
                if mtype == 0x51 and length == 3:
                    tempos.append((tick, int.from_bytes(payload, 'big')))
                elif mtype == 0x58 and length >= 2:
                    timesigs.append((tick, '%d/%d' % (payload[0], 2 ** payload[1])))
                elif mtype == 0x03 and not name:
                    name = payload.decode('latin-1', 'replace').strip()
                continue
            if b in (0xF0, 0xF7):
                length, p = read_vlq(data, p + 1, end)
                p += length
                status = None
                continue
            if b & 0x80:
                status = b
                p += 1
            elif status is None:
                raise Fail('第 %d 条音轨第 %d 字节：没有状态字节却出现了数据（running status 无起点）' % (track_index + 1, p))
            kind, ch = status & 0xF0, status & 0x0F
            if 0xF0 <= status:
                raise Fail('第 %d 条音轨第 %d 字节：不认识的系统消息 0x%02X' % (track_index + 1, p, status))
            n = 1 if kind in (0xC0, 0xD0) else 2
            if p + n > end:
                raise Fail('第 %d 条音轨在第 %d 字节处截断' % (track_index + 1, p))
            d = data[p:p + n]
            p += n
            if kind == 0x90 and d[1] > 0:
                open_notes.setdefault((ch, d[0]), []).append((tick, d[1]))
            elif kind == 0x80 or (kind == 0x90 and d[1] == 0):
                stack = open_notes.get((ch, d[0]))
                if stack:
                    on, vel = stack.pop(0)
                    notes.append({'on': on, 'off': max(tick, on), 'pitch': d[0], 'vel': vel, 'track': track_index, 'ch': ch})
                else:
                    orphan_offs += 1
            elif kind == 0xB0 and d[0] == 64:
                pedal += 1
            elif kind == 0xC0:
                programs.add(d[0])
        for (ch, pitch), stack in open_notes.items():
            for on, vel in stack:
                unterminated += 1
                notes.append({'on': on, 'off': max(tick, on), 'pitch': pitch, 'vel': vel, 'track': track_index, 'ch': ch})
        track_names.append(name)
        track_index += 1
    if track_index == 0:
        raise Fail(path + ' 里一条音轨（MTrk）都没有')
    tempos.sort(key=lambda x: x[0])
    if not tempos or tempos[0][0] > 0:
        tempos.insert(0, (0, 500000))
    notes.sort(key=lambda x: (x['on'], x['pitch']))
    return {
        'format': fmt, 'tracks': track_index, 'declared_tracks': ntrks, 'track_names': track_names,
        'tpq': tpq, 'tempos': tempos, 'timesigs': sorted(timesigs), 'notes': notes, 'pedal': pedal,
        'programs': sorted(programs), 'unterminated': unterminated, 'orphan_offs': orphan_offs,
        'sha256': hashlib.sha256(data).hexdigest(),
    }


class Clock:
    """tick → 秒。给了 bpm 就是恒速，否则照文件的速度表（分段累加）"""

    def __init__(self, tpq: int, tempos: list[tuple[int, int]], bpm: float | None):
        self.tpq = tpq
        self.bpm = bpm
        self.ticks: list[int] = []
        self.secs: list[float] = []
        self.us: list[int] = []
        acc, last_tick, last_us = 0.0, 0, tempos[0][1]
        for tick, us in tempos:
            acc += (tick - last_tick) * last_us / 1e6 / tpq
            if self.ticks and self.ticks[-1] == tick:
                self.us[-1] = us
            else:
                self.ticks.append(tick)
                self.secs.append(acc)
                self.us.append(us)
            last_tick, last_us = tick, us

    def sec(self, tick: float) -> float:
        if self.bpm:
            return tick / self.tpq * 60.0 / self.bpm
        i = bisect.bisect_right(self.ticks, tick) - 1
        i = max(i, 0)
        return self.secs[i] + (tick - self.ticks[i]) * self.us[i] / 1e6 / self.tpq


def bpm_of(us: int) -> float:
    return round(60e6 / us, 3)


# ── 子命令 ──────────────────────────────────────────────

def cmd_info(args: argparse.Namespace) -> int:
    m = parse_midi(args.midi)
    clock = Clock(m['tpq'], m['tempos'], None)
    notes = m['notes']
    low, high = parse_note_name(args.low), parse_note_name(args.high)
    out_rng: dict[str, int] = {}
    for n in notes:
        if not low <= n['pitch'] <= high:
            out_rng[note_name(n['pitch'])] = out_rng.get(note_name(n['pitch']), 0) + 1
    bpms = [bpm_of(us) for _, us in m['tempos']]
    report = {
        'file': os.path.abspath(args.midi), 'sha256': m['sha256'],
        'format': m['format'], 'tracks': m['tracks'], 'track_names': m['track_names'],
        'ticks_per_quarter': m['tpq'],
        'tempo': {'initial_quarter_bpm': bpms[0], 'changes': len(bpms) - 1, 'min': min(bpms), 'max': max(bpms)},
        'time_signatures': [{'quarter': round(t / m['tpq'], 3), 'sig': s} for t, s in m['timesigs'][:12]],
        'duration_seconds': round(max((clock.sec(n['off']) for n in notes), default=0.0), 3),
        'length_quarters': round(max((n['off'] for n in notes), default=0) / m['tpq'], 3),
        'note_count': len(notes),
        'lowest': note_name(min(n['pitch'] for n in notes)) if notes else None,
        'highest': note_name(max(n['pitch'] for n in notes)) if notes else None,
        'keyboard_range': [args.low.upper(), args.high.upper()],
        'out_of_range': [{'note': k, 'count': v} for k, v in sorted(out_rng.items(), key=lambda kv: parse_note_name(kv[0]))],
        'pedal_messages': m['pedal'], 'programs': m['programs'],
        'channels': sorted({n['ch'] for n in notes}),
        'unterminated_notes': m['unterminated'], 'note_offs_without_on': m['orphan_offs'],
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


def parse_sections(s: str) -> list[tuple[float, float]]:
    out = []
    for part in s.split(','):
        part = part.strip()
        if not part:
            continue
        if '-' not in part:
            raise Fail('--sections 每段写成 起-止（四分音符拍数），比如 0-32,0-28,32-64')
        a, b = part.split('-', 1)
        try:
            fa, fb = float(a), float(b)
        except ValueError:
            raise Fail('--sections 里「' + part + '」不是数字区间')
        if fa < 0 or fb <= fa:
            raise Fail('--sections 里「' + part + '」：起点要 ≥0、终点要大于起点')
        out.append((fa, fb))
    if not out:
        raise Fail('--sections 是空的')
    return out


def cmd_build(args: argparse.Namespace) -> int:
    if args.speed <= 0:
        raise Fail('--speed 要大于 0')
    if args.bpm is not None and args.bpm <= 0:
        raise Fail('--bpm 要大于 0')
    if args.start < 0:
        raise Fail('--start 不能是负数')
    if args.seconds is not None and args.seconds <= 0:
        raise Fail('--seconds 要大于 0')
    low, high = parse_note_name(args.low), parse_note_name(args.high)
    if low > high:
        raise Fail('--low 比 --high 还高')
    out_path = os.path.abspath(args.output)
    if os.path.exists(out_path):
        raise Fail('输出文件已经存在，不覆盖：' + out_path)

    m = parse_midi(args.midi)
    clock = Clock(m['tpq'], m['tempos'], args.bpm)
    tpq = m['tpq']

    # 1. 换算成秒；需要时按段落拼接
    evs = []
    if args.sections:
        secs = parse_sections(args.sections)
        cursor = 0.0
        for i, (qa, qb) in enumerate(secs):
            ta_tick, tb_tick = qa * tpq, qb * tpq
            ta, tb = clock.sec(ta_tick), clock.sec(tb_tick)
            last = i == len(secs) - 1
            for n in m['notes']:
                if ta_tick <= n['on'] < tb_tick:
                    on_s, off_s = clock.sec(n['on']), clock.sec(n['off'])
                    if not last:
                        off_s = min(off_s, tb)
                    evs.append({**n, 'on_s': cursor + on_s - ta, 'off_s': cursor + off_s - ta})
            cursor += tb - ta
        sections = [[a, b] for a, b in secs]
    else:
        sections = None
        for n in m['notes']:
            evs.append({**n, 'on_s': clock.sec(n['on']), 'off_s': clock.sec(n['off'])})

    # 2. 取窗口（起点按变速前的秒数，长度按变速后的秒数）
    start = args.start
    base_len = args.seconds * args.speed if args.seconds is not None else None
    picked = []
    for e in evs:
        on, off = e['on_s'], e['off_s']
        if on < start:
            if off > start:  # 开始时还在响：带进来，只算剩下的时值
                picked.append({**e, 'on_s': start, 'carried': True})
            continue
        if base_len is not None and on >= start + base_len:
            continue
        picked.append(e)

    # 3. 平移、变速、截尾
    out_notes = []
    for e in picked:
        t = (e['on_s'] - start) / args.speed
        d = (e['off_s'] - e['on_s']) / args.speed
        if args.seconds is not None and args.tail == 'clip':
            d = min(d, args.seconds - t)
        if d <= 0:
            continue
        out_notes.append({**e, 't': t, 'd': d})

    # 4. 移调、音域
    out_rng: dict[str, int] = {}
    shifted = 0
    for e in out_notes:
        p = e['pitch'] + args.transpose
        if not low <= p <= high:
            out_rng[note_name(p)] = out_rng.get(note_name(p), 0) + 1
            if args.range_policy == 'octave':
                while p < low:
                    p += 12
                while p > high:
                    p -= 12
                if not low <= p <= high:
                    raise Fail('音域 %s–%s 不到一个八度，%s 挪不进来' % (args.low, args.high, note_name(e['pitch'] + args.transpose)))
                shifted += 1
        e['p'] = p
    if out_rng and args.range_policy == 'error':
        listing = '，'.join('%s×%d' % (k, v) for k, v in sorted(out_rng.items(), key=lambda kv: parse_note_name(kv[0])))
        raise Fail('有超出 %s–%s 的音：%s。要么换段落、要么移调、要么明说改编后用 --range-policy octave' % (args.low.upper(), args.high.upper(), listing))

    # 5. 毫秒化、配键位
    rows = []
    for e in out_notes:
        ts = int(round(e['t'] * 1000))
        dur = max(1, int(round(e['d'] * 1000)))
        key = KEY_MAP.get(e['p'])
        rows.append({
            'note': note_name(e['p']), 'midi': e['p'], 'timestamp': ts, 'duration': dur,
            'velocity': round(e['vel'] / 127, 3),
            'key': key[0] if key else None, 'shift': key[1] if key else None,
            'track': e['track'], 'channel': e['ch'],
            **({'carried_in': True} if e.get('carried') else {}),
        })
    rows.sort(key=lambda r: (r['timestamp'], r['midi']))

    # 同一个键前一次没松、后一次又按下
    overlaps, examples = 0, []
    last_end: dict[int, tuple[int, int]] = {}
    for r in rows:
        prev = last_end.get(r['midi'])
        if prev and r['timestamp'] < prev[1]:
            overlaps += 1
            if len(examples) < 8:
                examples.append({'note': r['note'], 'first_at_ms': prev[0], 'first_until_ms': prev[1], 'second_at_ms': r['timestamp']})
        end = r['timestamp'] + r['duration']
        if not prev or end > prev[1]:
            last_end[r['midi']] = (r['timestamp'], end)

    init_bpm = args.bpm if args.bpm else bpm_of(m['tempos'][0][1])
    scope = 'excerpt' if (args.start > 0 or args.seconds is not None) else 'whole'
    meta = {
        'title': args.title, 'source_file': os.path.basename(args.midi), 'source_sha256': m['sha256'],
        'source_url': args.source_url, 'license': args.license,
        'scope': scope, 'sections_quarters': sections,
        'window': {'start_seconds': args.start, 'seconds': args.seconds, 'tail': args.tail if args.seconds is not None else None},
        'speed': args.speed, 'transpose': args.transpose,
        'quarter_bpm': round(init_bpm * args.speed, 3),
        'tempo_source': 'override' if args.bpm else 'file',
        'tempo_changes': 0 if args.bpm else len(m['tempos']) - 1,
        'keyboard_range': [args.low.upper(), args.high.upper()], 'range_policy': args.range_policy,
        'out_of_range_before_shift': [{'note': k, 'count': v} for k, v in sorted(out_rng.items(), key=lambda kv: parse_note_name(kv[0]))],
        'octave_shifted': shifted,
        'same_key_overlaps': overlaps, 'same_key_overlap_examples': examples,
        'pedal': '源文件里有 %d 条延音踏板消息，没有并进时值' % m['pedal'],
        'note_count': len(rows),
        'last_release_seconds': round(max((r['timestamp'] + r['duration'] for r in rows), default=0) / 1000, 3),
    }
    doc = {'metadata': meta, 'time_unit': 'milliseconds', 'notes': rows}
    try:
        with open(out_path, 'x', encoding='utf-8') as f:
            json.dump(doc, f, ensure_ascii=False, indent=1)
            f.write('\n')
    except FileExistsError:
        raise Fail('输出文件已经存在，不覆盖：' + out_path)
    except OSError as e:
        raise Fail('写不了 ' + out_path + '：' + str(e))
    print(json.dumps({'output': out_path, 'metadata': meta}, ensure_ascii=False, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog='midi_to_key_events.py',
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog='例：\n'
               '  python3 -I midi_to_key_events.py info gymnopedie_1.mid\n'
               '  python3 -I midi_to_key_events.py build fur_Elise_WoO59.mid --output /tmp/run1/elise-5s.json \\\n'
               '      --start 0 --seconds 5 --tail natural --range-policy keep \\\n'
               '      --title "致爱丽丝（片段）" --license "Public Domain" --source-url https://www.mutopiaproject.org/...\n',
    )
    sub = ap.add_subparsers(dest='cmd', required=True)
    pi = sub.add_parser('info', help='打印一份 MIDI 的概况（JSON）')
    pi.add_argument('midi')
    pi.add_argument('--low', default='C2')
    pi.add_argument('--high', default='C7')
    pb = sub.add_parser('build', help='截取 / 变速 / 移调后写出按键事件 JSON（只新建，不覆盖）',
                        description='各选项的完整含义和输出格式见 python3 -I midi_to_key_events.py --help。')
    pb.add_argument('midi')
    pb.add_argument('--output', required=True, help='新文件路径（已存在就失败）')
    pb.add_argument('--bpm', type=float, default=None, help='整首按这个四分音符速度算，替代文件的速度表')
    pb.add_argument('--sections', default=None, help='按四分音符拍数取段落依次拼接，如 0-32,0-28,32-64')
    pb.add_argument('--start', type=float, default=0.0, help='从第几秒取（变速前）')
    pb.add_argument('--seconds', type=float, default=None, help='取多长（变速后的起音窗口）')
    pb.add_argument('--speed', type=float, default=1.0, help='变速倍数，>1 更快')
    pb.add_argument('--tail', choices=['natural', 'clip'], default='natural')
    pb.add_argument('--transpose', type=int, default=0, help='移几个半音')
    pb.add_argument('--range-policy', choices=['keep', 'error', 'octave'], default='keep')
    pb.add_argument('--low', default='C2')
    pb.add_argument('--high', default='C7')
    pb.add_argument('--title', default=None)
    pb.add_argument('--source-url', default=None)
    pb.add_argument('--license', default=None)
    args = ap.parse_args(argv)
    try:
        return cmd_info(args) if args.cmd == 'info' else cmd_build(args)
    except Fail as e:
        print('错误：' + str(e), file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
