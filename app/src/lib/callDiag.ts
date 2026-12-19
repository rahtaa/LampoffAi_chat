// Small local record of the last calls' connection steps (no keys, no addresses, no content),
// so "aramalarda sıkıntı var" can be traced: Ayarlar > Görüşme kaydı.
const KEY = 'lampoff_calldiag';
const MAX = 120;

export function diag(msg: string): void {
  try {
    const d = new Date();
    const t = `${d.toLocaleDateString('tr-TR')} ${d.toLocaleTimeString('tr-TR')}`;
    const lines = readDiag();
    lines.push(`${t}  ${msg}`);
    localStorage.setItem(KEY, JSON.stringify(lines.slice(-MAX)));
  } catch {
    // storage full or blocked
  }
}

export function readDiag(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

export function clearDiag(): void {
  localStorage.removeItem(KEY);
}

/** Which way the media goes: direct (host/srflx) or through the relay (TURN), plus its protocol. */
export async function describePath(pc: RTCPeerConnection): Promise<string> {
  try {
    const stats = await pc.getStats();
    let pairId = '';
    stats.forEach((r) => {
      if (r.type === 'transport' && r.selectedCandidatePairId) pairId = r.selectedCandidatePairId;
    });
    let pair: any = null;
    stats.forEach((r: any) => {
      if ((pairId && r.id === pairId) || (!pairId && r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded')) pair = r;
    });
    if (!pair) return 'yol bilinmiyor';
    const loc: any = stats.get(pair.localCandidateId);
    const rem: any = stats.get(pair.remoteCandidateId);
    const name = (c: any) => (c ? `${c.candidateType}${c.candidateType === 'relay' && c.relayProtocol ? '/' + c.relayProtocol : ''}/${c.protocol}` : '?');
    const rtt = typeof pair.currentRoundTripTime === 'number' ? ` rtt=${Math.round(pair.currentRoundTripTime * 1000)}ms` : '';
    return `yol: ben=${name(loc)} karşı=${name(rem)}${rtt}`;
  } catch {
    return 'yol bilinmiyor';
  }
}
