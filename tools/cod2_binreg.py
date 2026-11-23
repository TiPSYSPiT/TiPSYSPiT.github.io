"""Dvar registrations read from the stock CoD2 1.3 binaries, for build-cod2-dvars.py.

Standard library only; CoD2's own reader (the CoD4 tools have their own). The arguments of every call
to the engine's Dvar_Register* functions are recovered by emulating the calling function from its
start: a small x86 decoder walks its straight-line code; registers, stack slots, 16-bit locals and
the x87 stack hold constants where they can be known (None otherwise). At a forward branch the state
is kept and taken up again where the branch lands after an unconditional jump. Values that are not
constants at the call stay None: nothing is guessed. All CoD2 register functions are cdecl.

The binaries and their register functions:
  CoD2MP_s.exe          Windows client: addresses as CoD2x's shared/cod2_dvars.h names them
                        (ADDR(windows, linux)) and RegisterNew / Vec2 / Vec4 / Color from its
                        decompile (src/other/CoD2MP_s.c)
  gfx_d3d_mp_x86_s.dll  the renderer: it calls the engine through a table of function pointers
                        (call dword [slot]); the slots by what is passed through them
  cod2_lnxded           Linux dedicated server (CoD2x's bin/linux): the cod2_dvars.h addresses, and
                        RegisterNew (0x080B3F22: called by the wrappers with a type argument) and
                        RegisterColor (0x080B4300: g_TeamColor_Allies / _Axis) found by their calls

registrations(data, funcs) -> (list of dicts: va, func, kind, name, type, flags, default, min, max,
values; the PE/ELF reader)
"""

import bisect
import collections
import re
import struct

TYPES = ["bool", "float", "vec2", "vec3", "vec4", "int", "enum", "string", "color"]
EAX, ECX, EDX, EBX, ESP, EBP, ESI, EDI = range(8)

_MODRM1 = set(list(range(0x00, 0x04)) + list(range(0x08, 0x0C)) + list(range(0x10, 0x14)) +
              list(range(0x18, 0x1C)) + list(range(0x20, 0x24)) + list(range(0x28, 0x2C)) +
              list(range(0x30, 0x34)) + list(range(0x38, 0x3C)) + [0x62, 0x63, 0x69, 0x6B] +
              list(range(0x80, 0x90)) + [0xC0, 0xC1, 0xC4, 0xC5, 0xC6, 0xC7] + list(range(0xD0, 0xD4)) +
              list(range(0xD8, 0xE0)) + [0xF6, 0xF7, 0xFE, 0xFF])
_IMM8 = set([0x04, 0x0C, 0x14, 0x1C, 0x24, 0x2C, 0x34, 0x3C, 0x6A, 0x6B, 0x80, 0x82, 0x83, 0xA8, 0xC0, 0xC1,
             0xC6, 0xCD, 0xE0, 0xE1, 0xE2, 0xE3, 0xE4, 0xE5, 0xE6, 0xE7, 0xEB] + list(range(0x70, 0x80)) +
            list(range(0xB0, 0xB8)))
_IMM32 = set([0x05, 0x0D, 0x15, 0x1D, 0x25, 0x2D, 0x35, 0x3D, 0x68, 0x69, 0x81, 0xA9, 0xC7, 0xE8, 0xE9] +
             list(range(0xB8, 0xC0)))
_PREFIX = set([0x66, 0x67, 0xF2, 0xF3, 0x26, 0x2E, 0x36, 0x3E, 0x64, 0x65, 0xF0])


def _f32(u):
    return struct.unpack("<f", struct.pack("<I", u & 0xFFFFFFFF))[0]


def _u32(f):
    return struct.unpack("<I", struct.pack("<f", f))[0]


def _s32(u):
    return u - (1 << 32) if u & 0x80000000 else u


class _Exe:
    def __init__(self, data):
        self.data = data
        self.sections = []
        if data[:4] == b"\x7fELF":
            shoff = struct.unpack_from("<I", data, 0x20)[0]
            shentsize, shnum, shstrndx = struct.unpack_from("<HHH", data, 0x2E)
            hdrs = [struct.unpack_from("<IIIIIIIIII", data, shoff + i * shentsize) for i in range(shnum)]
            strtab = hdrs[shstrndx][4]
            for h in hdrs:
                name = data[strtab + h[0]:data.index(b"\0", strtab + h[0])].decode("latin-1")
                if h[3] and h[1] != 8:          # has an address, not NOBITS
                    self.sections.append((name, h[3], h[4], h[5]))
        else:
            pe = struct.unpack_from("<I", data, 0x3C)[0]
            count = struct.unpack_from("<H", data, pe + 6)[0]
            opt = struct.unpack_from("<H", data, pe + 20)[0]
            base = struct.unpack_from("<I", data, pe + 24 + 28)[0]
            for i in range(count):
                o = pe + 24 + opt + 40 * i
                _, va, raw_size, raw = struct.unpack_from("<IIII", data, o + 8)
                name = data[o:o + 8].rstrip(b"\0").decode("latin-1")
                self.sections.append((name, base + va, raw, raw_size))
        text = [s for s in self.sections if s[0] == ".text"][0]
        self.code_va = text[1]
        self.code = data[text[2]:text[2] + text[3]]

    def off(self, va):
        for _, sva, raw, size in self.sections:
            if sva <= va < sva + size:
                return raw + va - sva
        return None

    def rd32(self, va):
        o = self.off(va)
        return struct.unpack_from("<I", self.data, o)[0] if o is not None and o + 4 <= len(self.data) else None

    def cstr(self, va):
        if va is None:
            return None
        if va == 0:
            return ""
        o = self.off(va)
        if o is None:
            return None
        end = self.data.find(b"\0", o, o + 1024)
        if end < 0:
            return None
        try:
            return self.data[o:end].decode("latin-1")
        except UnicodeDecodeError:
            return None

    # ---- instruction lengths (the x86-32 subset MSVC emits) ----

    def _modrm_len(self, p):
        m = self.code[p]
        mod, rm = m >> 6, m & 7
        n = 1
        if mod != 3 and rm == 4:
            n += 1
            if mod == 0 and (self.code[p + 1] & 7) == 5:
                n += 4
        if mod == 0 and rm == 5:
            n += 4
        elif mod == 1:
            n += 1
        elif mod == 2:
            n += 4
        return n

    def insn(self, p):
        """(length, prefixes, opcode bytes, modrm position, immediate position, immediate size)"""
        code, s, pre = self.code, p, []
        while code[p] in _PREFIX:
            pre.append(code[p])
            p += 1
        op16 = 0x66 in pre
        b = code[p]
        if b == 0x0F:
            b2 = code[p + 1]
            p += 2
            if 0x80 <= b2 <= 0x8F:
                return p - s + 4, pre, (0x0F, b2), None, p, 4
            if b2 in (0x05, 0x06, 0x07, 0x08, 0x09, 0x0B, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x77, 0xA0, 0xA1,
                      0xA2, 0xA8, 0xA9, 0xAA) or 0xC8 <= b2 <= 0xCF:
                return p - s, pre, (0x0F, b2), None, None, 0
            if b2 == 0x38:
                p += 1
                return p - s + self._modrm_len(p), pre, (0x0F, 0x38), p, None, 0
            if b2 == 0x3A:
                p += 1
                ml = self._modrm_len(p)
                return p - s + ml + 1, pre, (0x0F, 0x3A), p, p + ml, 1
            ml = self._modrm_len(p)
            imm = 1 if b2 in (0x70, 0x71, 0x72, 0x73, 0xBA, 0xA4, 0xAC, 0xC2, 0xC4, 0xC5, 0xC6) else 0
            return p - s + ml + imm, pre, (0x0F, b2), p, (p + ml) if imm else None, imm
        p += 1
        if b in _MODRM1:
            ml = self._modrm_len(p)
            reg = (code[p] >> 3) & 7
            if b in (0x69, 0x81, 0xC7) or (b == 0xF7 and reg in (0, 1)):
                isz = 2 if op16 else 4
            elif b in _IMM8 or (b == 0xF6 and reg in (0, 1)):
                isz = 1
            else:
                isz = 0
            return p - s + ml + isz, pre, (b,), p, (p + ml) if isz else None, isz
        if b in _IMM32:
            isz = 2 if (op16 and b not in (0xE8, 0xE9)) else 4
            return p - s + isz, pre, (b,), None, p, isz
        if b in _IMM8:
            return p - s + 1, pre, (b,), None, p, 1
        if b in (0xA0, 0xA1, 0xA2, 0xA3):
            return p - s + 4, pre, (b,), None, p, 4
        if b in (0xC2, 0xCA):
            return p - s + 2, pre, (b,), None, p, 2
        if b == 0xC8:
            return p - s + 3, pre, (b,), None, p, 3
        if b in (0x9A, 0xEA):
            return p - s + 6, pre, (b,), None, p, 6
        return p - s, pre, (b,), None, None, 0

    def ea(self, p, R):
        """The operand of the modrm at p: ("reg", r) / ("stack", offset) / ("abs", address) / None; and its reg field."""
        code = self.code
        m = code[p]
        mod, reg, rm = m >> 6, (m >> 3) & 7, m & 7
        q = p + 1
        if mod == 3:
            return ("reg", rm), reg
        if rm == 4:
            sib = code[q]
            q += 1
            idx, bs = (sib >> 3) & 7, sib & 7
            if idx != 4:
                return None, reg
            if mod == 0 and bs == 5:
                return ("abs", struct.unpack_from("<I", code, q)[0]), reg
            basev = R[bs]
        elif mod == 0 and rm == 5:
            return ("abs", struct.unpack_from("<I", code, q)[0]), reg
        else:
            basev = R[rm]
        disp = 0
        if mod == 1:
            disp = struct.unpack_from("<b", code, q)[0]
        elif mod == 2:
            disp = struct.unpack_from("<i", code, q)[0]
        if isinstance(basev, tuple) and basev[0] == "stack":
            return ("stack", basev[1] + disp), reg
        return None, reg

    def target(self, p):
        return (self.code_va + p + 5 + struct.unpack_from("<i", self.code, p + 1)[0]) & 0xFFFFFFFF

    # ---- emulation ----

    def run(self, start, end, funcs, out):
        code = self.code
        R = [None] * 8
        R[ESP] = ("stack", 0)
        S, FP, AL = {}, [], None
        pending, dead = {}, False
        p = start
        while p < end:
            if p in pending:
                state = pending.pop(p)
                if dead:
                    R, S, FP, AL = list(state[0]), dict(state[1]), list(state[2]), state[3]
                    dead = False
            try:
                L, pre, op, mp, ip, isz = self.insn(p)
            except IndexError:
                break
            if (len(op) == 1 and 0x70 <= op[0] <= 0x7F) or (len(op) == 2 and 0x80 <= op[1] <= 0x8F):
                rel = struct.unpack_from("<b" if len(op) == 1 else "<i", code, ip)[0]
                if rel > 0 and not dead:
                    pending.setdefault(p + L + rel, (list(R), dict(S), list(FP), AL))
            imm = None
            if ip is not None and isz in (1, 2, 4):
                imm = struct.unpack_from({1: "<b", 2: "<h", 4: "<i"}[isz], code, ip)[0] & 0xFFFFFFFF
            b = op[0] if len(op) == 1 else None
            esp = R[ESP][1] if isinstance(R[ESP], tuple) else None
            m = code[mp] if mp is not None else None
            if b is not None and 0x50 <= b <= 0x57 and esp is not None:                  # push reg
                R[ESP] = ("stack", esp - 4)
                S[esp - 4] = R[b - 0x50]
            elif b in (0x68, 0x6A) and esp is not None:                                   # push imm
                R[ESP] = ("stack", esp - 4)
                S[esp - 4] = imm
            elif b is not None and 0x58 <= b <= 0x5F and esp is not None:                 # pop reg
                R[b - 0x58] = S.get(esp)
                R[ESP] = ("stack", esp + 4)
            elif b is not None and 0xB8 <= b <= 0xBF and not pre:                         # mov r32, imm
                R[b - 0xB8] = imm
                if b == 0xB8:
                    AL = imm & 0xFF
            elif b == 0xB0:                                                               # mov al, imm8
                AL, R[EAX] = imm & 0xFF, None
            elif b in (0x83, 0x81) and m == 0xE4:                                         # and esp, -N
                pass
            elif b in (0x83, 0x81) and m in (0xEC, 0xC4) and esp is not None:             # sub / add esp
                R[ESP] = ("stack", esp - _s32(imm) if m == 0xEC else esp + _s32(imm))
            elif b in (0x33, 0x31, 0x2B, 0x29) and (m >> 6) == 3 and ((m >> 3) & 7) == (m & 7):   # xor r, r
                R[m & 7] = 0
                if m & 7 == EAX:
                    AL = 0
            elif b in (0x32, 0x30) and m == 0xC0:                                         # xor al, al
                AL = 0
            elif b == 0x8B:                                                               # mov r32, r/m32
                src, reg = self.ea(mp, R)
                if src and src[0] == "reg":
                    R[reg] = R[src[1]]
                elif src and src[0] == "stack":
                    R[reg] = S.get(src[1])
                elif src and src[0] == "abs":
                    R[reg] = self.rd32(src[1])
                else:
                    R[reg] = None
                if reg == EAX:
                    AL = R[EAX] & 0xFF if isinstance(R[EAX], int) else None
            elif b == 0x89:                                                               # mov r/m32, r32
                dst, reg = self.ea(mp, R)
                if dst and dst[0] == "reg":
                    R[dst[1]] = R[reg]
                elif dst and dst[0] == "stack":
                    S[dst[1]] = R[reg]
            elif b == 0x88:                                                               # mov r/m8, r8
                dst, reg = self.ea(mp, R)
                if reg == 0:
                    r8 = AL
                elif reg < 4:
                    r8 = R[reg] & 0xFF if isinstance(R[reg], int) else None
                else:
                    r8 = (R[reg - 4] >> 8) & 0xFF if isinstance(R[reg - 4], int) else None
                if dst and dst[0] == "stack":
                    S[dst[1]] = r8
                elif dst and dst[0] == "reg":
                    R[dst[1]] = None
            elif b == 0x8A:                                                               # mov r8, r/m8
                _, reg = self.ea(mp, R)
                if reg == 0:
                    AL = None
                R[reg] = None
            elif b == 0xC7:                                                               # mov r/m32, imm32
                dst, _ = self.ea(mp, R)
                if dst and dst[0] == "stack":
                    S[dst[1]] = imm
                elif dst and dst[0] == "reg":
                    R[dst[1]] = imm
            elif b == 0xC6:                                                               # mov r/m8, imm8
                dst, _ = self.ea(mp, R)
                if dst and dst[0] == "stack":
                    S[dst[1]] = imm & 0xFF
            elif b == 0x8D:                                                               # lea
                src, reg = self.ea(mp, R)
                R[reg] = src if src and src[0] == "stack" else None
            elif b == 0xD9 and mp is not None:
                reg = (m >> 3) & 7
                if m == 0xE8:
                    FP.append(1.0)                                                        # fld1
                elif m == 0xEE:
                    FP.append(0.0)                                                        # fldz
                elif m == 0xE0:
                    if FP and FP[-1] is not None:
                        FP[-1] = -FP[-1]                                                  # fchs
                elif m >= 0xC0:
                    if m < 0xC8:
                        FP.append(None)                                                   # fld st(i)
                elif reg == 0:                                                            # fld m32
                    src, _ = self.ea(mp, R)
                    v = self.rd32(src[1]) if src and src[0] == "abs" else (
                        S.get(src[1]) if src and src[0] == "stack" else None)
                    FP.append(_f32(v) if isinstance(v, int) else None)
                elif reg in (2, 3):                                                       # fst / fstp m32
                    dst, _ = self.ea(mp, R)
                    v = FP[-1] if FP else None
                    if dst and dst[0] == "stack":
                        S[dst[1]] = _u32(v) if v is not None else None
                    if reg == 3 and FP:
                        FP.pop()
            elif b == 0xDD and mp is not None:
                reg = (m >> 3) & 7
                if 0xD8 <= m <= 0xDF:
                    if FP:
                        FP.pop()
                elif reg == 0:
                    FP.append(None)
                elif reg == 3 and FP:
                    FP.pop()
            elif b == 0xDB and mp is not None and ((m >> 3) & 7) == 0:                     # fild m32
                src, _ = self.ea(mp, R)
                v = S.get(src[1]) if src and src[0] == "stack" else (
                    self.rd32(src[1]) if src and src[0] == "abs" else None)
                FP.append(float(_s32(v)) if isinstance(v, int) else None)
            elif b in (0xD8, 0xDA, 0xDB, 0xDC, 0xDE, 0xDF) and mp is not None:
                if FP:
                    FP[-1] = None
            elif b in (0x81, 0x83) and mp is not None and ((m >> 3) & 7) in (0, 1, 4) and (m >> 6) != 3:
                dst, _ = self.ea(mp, R)                                                  # add / or / and on a stack slot
                if dst and dst[0] == "stack":
                    old = S.get(dst[1])
                    op_ = (m >> 3) & 7
                    if isinstance(old, int) and imm is not None:
                        S[dst[1]] = (old + imm if op_ == 0 else old | imm if op_ == 1 else old & imm) & 0xFFFFFFFF
                    else:
                        S[dst[1]] = None
            elif b == 0xFF and mp is not None and m == 0x15:                              # call [slot]
                slot = struct.unpack_from("<I", code, mp + 1)[0]
                if slot in funcs and esp is not None:
                    out.append(self.read_call(funcs[slot], esp, S, R, AL, self.code_va + p))
                R[EAX] = R[ECX] = R[EDX] = None
                AL = None
            elif b == 0xE8:                                                               # call
                t = (self.code_va + p + L + imm) & 0xFFFFFFFF
                if t in funcs and esp is not None:
                    out.append(self.read_call(funcs[t], esp, S, R, AL, self.code_va + p))
                R[EAX] = R[ECX] = R[EDX] = None
                AL = None
            elif b in (0xC3, 0xC2, 0xE9, 0xEB, 0xCC):                                     # ret / jmp
                dead = True
            elif mp is not None and b is not None:
                # anything else with a modrm: the registers it may write become unknown
                reg = (m >> 3) & 7
                if b in (0x03, 0x0B, 0x13, 0x1B, 0x23, 0x2B, 0x33, 0x69, 0x6B, 0x02, 0x0A, 0x12, 0x1A, 0x22,
                         0x2A, 0x32, 0x63):
                    if reg != ESP:
                        R[reg] = None
                    if reg == 0:
                        AL = None
                if (m >> 6) == 3 and b not in (0x38, 0x39, 0x3A, 0x3B, 0x84, 0x85):
                    if (m & 7) == ESP:
                        if b in (0x81, 0x83, 0x2B, 0x03, 0x29, 0x01):
                            R[ESP] = None
                    else:
                        R[m & 7] = None
                    if (m & 7) == 0:
                        AL = None
            elif len(op) == 2 and mp is not None:
                o2 = op[1]
                reg = (m >> 3) & 7
                if 0x90 <= o2 <= 0x9F:                                                    # setcc
                    if (m >> 6) == 3 and (m & 7) == 0:
                        AL = None
                elif o2 in (0xB6, 0xB7) and (m >> 6) == 3 and (o2 == 0xB7 or (m & 7) < 4):  # movzx r32, r16 / r8
                    v = R[m & 7]
                    R[reg] = (v & (0xFF if o2 == 0xB6 else 0xFFFF)) if isinstance(v, int) else None
                    if reg == 0:
                        AL = R[0] & 0xFF if isinstance(R[0], int) else None
                elif o2 in (0xB6, 0xB7) and (m >> 6) != 3:                                # movzx r32, m8 / m16
                    src, _ = self.ea(mp, R)
                    v = S.get(src[1]) if src and src[0] == "stack" else None
                    R[reg] = (v & (0xFF if o2 == 0xB6 else 0xFFFF)) if isinstance(v, int) else None
                    if reg == 0:
                        AL = R[0] & 0xFF if isinstance(R[0], int) else None
                elif o2 in (0xB6, 0xB7, 0xBE, 0xBF, 0xAF) or 0x40 <= o2 <= 0x4F:          # movzx / imul / cmov
                    R[reg] = None
                    if reg == 0:
                        AL = None
            elif b is not None and 0x40 <= b <= 0x4F:                                     # inc / dec
                r = b & 7
                R[r] = (R[r] + (1 if b < 0x48 else -1)) & 0xFFFFFFFF if isinstance(R[r], int) else None
            elif b in (0x05, 0x0D, 0x25, 0x2D, 0x35) and isinstance(R[EAX], int) and imm is not None:   # op eax, imm32
                v = R[EAX]
                v = {0x05: v + imm, 0x0D: v | imm, 0x25: v & imm, 0x2D: v - imm, 0x35: v ^ imm}[b] & 0xFFFFFFFF
                R[EAX], AL = v, v & 0xFF
            elif b in (0x05, 0x2D, 0x25, 0x0D, 0x35, 0x15, 0x1D, 0x04, 0x0C, 0x24, 0x2C, 0x34):
                R[EAX], AL = None, None
            elif b == 0x99:
                R[EDX] = None
            elif b is not None and 0x91 <= b <= 0x97:                                     # xchg eax, r
                R[EAX], R[b - 0x90] = R[b - 0x90], R[EAX]
            p += L

    def enum_list(self, va, count=None):
        if not isinstance(va, int):
            return None
        out = []
        for i in range(count if isinstance(count, int) and 0 < count < 64 else 64):
            s = self.rd32(va + 4 * i)
            if not s:
                break
            v = self.cstr(s)
            if v is None:
                break
            out.append(v)
        return out or None

    LAYOUT = {"bool": ["name", "v0", "flags"], "int": ["name", "v0", "min", "max", "flags"],
              "float": ["name", "v0", "min", "max", "flags"], "string": ["name", "v0", "flags"],
              "enum": ["name", "list", "v0", "flags"], "color": ["name", "v0", "v1", "v2", "v3", "flags"],
              "vec2": ["name", "v0", "v1", "min", "max", "flags"],
              "vec3": ["name", "v0", "v1", "v2", "min", "max", "flags"],
              "vec4": ["name", "v0", "v1", "v2", "v3", "min", "max", "flags"],
              "new": ["name", "type", "flags", "v0", "min", "max"]}

    def read_call(self, kind, esp, S, R, AL, va):
        roles = self.LAYOUT[kind]
        a = {r: S.get(esp + 4 * i) for i, r in enumerate(roles)}
        e = {"va": va, "kind": kind}
        e["name"] = self.cstr(a["name"]) if isinstance(a["name"], int) else None
        fl = a["flags"]
        e["flags"] = fl & 0xFFFF if isinstance(fl, int) else None
        ty = kind
        if kind == "new":
            ty = TYPES[a["type"]] if isinstance(a["type"], int) and a["type"] < len(TYPES) else None
        e["type"] = ty
        flt = lambda v: _f32(v) if isinstance(v, int) else None
        it = lambda v: _s32(v) if isinstance(v, int) else None
        if ty == "bool":
            e["default"] = None if a["v0"] is None else (1 if a["v0"] & 0xFF else 0)
        elif ty == "int":
            e["default"], e["min"], e["max"] = it(a["v0"]), it(a.get("min")), it(a.get("max"))
        elif ty == "float":
            e["default"], e["min"], e["max"] = flt(a["v0"]), flt(a.get("min")), flt(a.get("max"))
        elif ty == "string":
            e["default"] = self.cstr(a["v0"]) if isinstance(a["v0"], int) else None
        elif ty == "enum":
            e["values"] = self.enum_list(a.get("list"))
            idx = it(a["v0"])
            e["default"] = e["values"][idx] if e["values"] and idx is not None and 0 <= idx < len(e["values"]) else None
        elif ty in ("color", "vec2", "vec3", "vec4") and kind != "new":
            n = {"color": 4, "vec2": 2, "vec3": 3, "vec4": 4}[ty]
            e["default"] = [flt(a["v%d" % i]) for i in range(n)]
            if ty != "color":
                e["min"], e["max"] = flt(a["min"]), flt(a["max"])
        if e.get("name") is not None and not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", e["name"]):
            e["name"] = None
        return e


def registrations(data, funcs):
    """funcs: {address (or table slot): kind}."""
    exe = _Exe(data)
    code, cva = exe.code, exe.code_va
    starts, sites = set(), []
    for m in re.finditer(rb"\xE8(....)", code, re.S):
        t = exe.target(m.start())
        if cva <= t < cva + len(code):
            starts.add(t - cva)
        if t in funcs:
            sites.append(m.start())
    for m in re.finditer(rb"\xFF\x15(....)", code, re.S):
        if struct.unpack("<I", m.group(1))[0] in funcs:
            sites.append(m.start())
    # functions reached only through pointers: the bytes after int3 / nop padding start one too
    for m in re.finditer(rb"(?:\xCC|\x90){2,}", code):
        starts.add(m.end())
    ordered = sorted(starts)
    groups = collections.OrderedDict()
    for s_ in sites:
        i = bisect.bisect_right(ordered, s_) - 1
        if i >= 0:
            groups.setdefault(ordered[i], []).append(s_)
    out, seen = [], set()
    for start, ss in groups.items():
        found = []
        exe.run(start, max(ss) + 6, funcs, found)
        for r in found:
            if r["va"] in seen:
                continue
            seen.add(r["va"])
            r["func"] = cva + start
            out.append(r)
    return out, exe


# The register functions of each binary: {address or table slot: kind}
WINDOWS = {0x438040: "bool", 0x4380A0: "int", 0x438100: "float", 0x438340: "string", 0x4383A0: "enum",
           0x438410: "color", 0x438180: "vec2", 0x438210: "vec3", 0x4382A0: "vec4", 0x437DE0: "new"}
RENDERER = {0x101D4A40: "bool", 0x101D4A44: "int", 0x101D4A48: "float", 0x101D4A4C: "string",
            0x101D4A50: "enum", 0x101D4A54: "color", 0x101D4A5C: "vec3"}
LINUX = {0x080B3FD2: "bool", 0x080B403A: "int", 0x080B408C: "float", 0x080B4232: "string", 0x080B4292: "enum",
         0x080B4148: "vec3", 0x080B3F22: "new", 0x080B4300: "color"}
