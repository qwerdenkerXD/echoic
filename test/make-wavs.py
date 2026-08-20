import math, struct, wave, os
SR = 48000
os.makedirs(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'wav'), exist_ok=True)

def bassoon(f0, seconds=6.0, amp=0.32):
    n = int(SR * seconds)
    nyq = SR / 2
    parts = []
    k = 1
    while k * f0 < nyq * 0.9 and k <= 40:
        f = k * f0
        res = lambda fc, q: 1 / math.sqrt(1 + ((f/fc - fc/f)/q)**2)
        a = (res(440, 0.6) + 0.7*res(1180, 0.5) + 0.2) / (k ** 0.7)
        a *= 1 / (1 + (f/2600)**2)
        if k == 1: a *= 0.35
        parts.append((f, a, (k*1.7) % (2*math.pi)))
        k += 1
    norm = sum(a for _, a, _ in parts)
    out = []
    for i in range(n):
        v = sum(a*math.sin(2*math.pi*f*i/SR + p) for f, a, p in parts) / norm
        out.append(v * amp)
    return out

def write(path, samples):
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(b''.join(struct.pack('<h', max(-32767, min(32767, int(s*32767)))) for s in samples))

m2f = lambda m: 440 * 2**((m-69)/12)
for name, midi in [('Bb1', 34), ('G2', 43), ('A2', 45), ('G3', 55), ('C5', 72)]:
    write(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'wav', name + '.wav'), bassoon(m2f(midi)))
    print('wav/%s.wav  %.2f Hz' % (name, m2f(midi)))
