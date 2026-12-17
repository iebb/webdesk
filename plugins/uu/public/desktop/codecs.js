// Video codec preference.

/** Order H.264 first (packetization-mode=1, 42e01f as rtc.rs registers), keep RTX/RED/FEC, drop the rest. */
export function preferH264(codecs) {
  const h264 = codecs.filter((c) => /video\/h264/i.test(c.mimeType));
  if (h264.length === 0) return null;
  const score = (c) => {
    const f = c.sdpFmtpLine || '';
    return (/packetization-mode=1/.test(f) ? 0 : 2) + (/profile-level-id=42e01f/i.test(f) ? 0 : 1);
  };
  const extra = codecs.filter((c) => /video\/(rtx|red|ulpfec|flexfec)/i.test(c.mimeType));
  return [...h264.sort((a, b) => score(a) - score(b)), ...extra];
}
