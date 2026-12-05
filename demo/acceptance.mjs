import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { at, brief, calibration, delivery, enroll, gateway, ref, registry, signedReading } from './sample.mjs';

const command = fileURLToPath(new URL('../bin/desk.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'watershed-acceptance-'));
try {
  const database = join(work, 'demo.sqlite');
  const call = (args, input, code = 0) => {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', command, database, ...args],
      { encoding: 'utf8', input: input === undefined ? '' : JSON.stringify(input) });
    assert.equal(result.status, code, result.stderr);
    return JSON.parse(code === 0 ? result.stdout : result.stderr);
  };
  const put = (request, actor, sec, input) => call(['submit', actor, at(sec), request, '-'], input).result;
  const read = (view, args, sec) => call(['query', 'auditor', at(sec), '-'], { view, args });
  call(['init', 'registrar', at(0), 'init', '-'], registry());
  const cabinet = gateway(put, 'north-desk', 'pool');
  const inst = enroll(put, 'oxygen-1', 'meter');
  put('calibration', 'inspector', 7, calibration(inst));
  assert.equal(read('installation-proof', { installation: inst.installation }, 7).verified, true);
  const ahead = signedReading(inst, cabinet, 2, 13);
  const later = put('second-first', 'receiver', 14, delivery('second-first', cabinet, 14, [ahead]));
  assert.equal(later.advanced[0].head, 0);
  const first = signedReading(inst, cabinet, 1, 11);
  const received = put('earlier-second', 'receiver', 15, delivery('earlier-second', cabinet, 15, [first]));
  assert.equal(received.advanced[0].head, 2);
  assert.ok(received.advanced[0].consumed.every((row) => row.quality === 'eligible'));
  const proposal = put('morning', 'publisher', 24, brief({ readings: [ref(inst, 1), ref(inst, 2)] }));
  put('approval', 'inspector', 25, { kind: 'review-bulletin', bulletin: proposal.bulletin,
    seal: proposal.seal, decision: 'approved', note: '已核查读数及签名归属' });
  put('posted', 'publisher', 26, { kind: 'publish-bulletin', bulletin: proposal.bulletin });
  const packet = read('packet', { bulletin: proposal.bulletin }, 26);
  put('received', 'receiver', 27, { kind: 'acknowledge-bulletin', bulletin: proposal.bulletin,
    seal: proposal.seal, consumer: 'teaching-board', note: '记录实际使用' });
  const checkpoint = call(['audit', 'auditor']);
  const stopping = put('recalled', 'registrar', 28, { kind: 'withdraw-gateway', gateway: cabinet.gateway, reason: '停止该柜资格' });
  assert.deepEqual(stopping.affected, [proposal.bulletin]);
  const historical = read('verify-receipt', { packet, consumer: 'teaching-board' }, 29);
  assert.equal(historical.authentic, true);
  assert.equal(historical.followupRequired, true);
  assert.equal(historical.current, false);
  const old = call(['as-of', 'auditor', String(checkpoint.sequence), at(27), '-'], { view: 'verify', args: { packet } });
  assert.equal(old.answer.current, true);
  const spare = gateway(put, 'north-spare', 'pool', 30);
  const southDesk = gateway(put, 'south-desk', 'inlet', 30);
  const moved2 = enroll(put, 'oxygen-2', 'meter-2', 31);
  put('calibration-2', 'inspector', 34, calibration(moved2, { starts: at(35) }));
  put('north-first', 'receiver', 40, delivery('north-first', spare, 40, [
    signedReading(moved2, spare, 1, 36), signedReading(moved2, spare, 2, 37), signedReading(moved2, spare, 4, 39)]));
  put('move-order', 'registrar', 41, { kind: 'propose-transfer', installation: 'oxygen-2', site: 'inlet',
    cutover: at(50), inventoryBy: at(140), note: '合成溶氧仪迁往进水口' });
  put('south-accept', 'inlet-inspector', 42, { kind: 'confirm-transfer', transfer: 'move-order',
    side: 'acceptance', note: '新点位具备接收条件' });
  put('north-release', 'inspector', 43, { kind: 'confirm-transfer', transfer: 'move-order',
    side: 'release', note: '现场切离并清点尾件' });
  const tail = call(['query', 'publisher', at(43), '-'], { view: 'transfer', args: { transfer: 'move-order' } });
  assert.deepEqual(tail.tail.remaining, [3]);
  const south2 = enroll(put, 'oxygen-2-south', 'meter-2', 44, { site: 'inlet', prior: 'oxygen-2', starts: 50 });
  assert.equal(south2.generation, 2);
  put('calibration-3', 'inlet-inspector', 50, calibration(south2, { starts: at(50) }));
  const southFirst = put('south-first', 'receiver', 52, delivery('south-first', southDesk, 52,
    [signedReading(south2, southDesk, 1, 51)]));
  assert.equal(southFirst.advanced[0].consumed[0].quality, 'eligible');
  const late = put('north-late', 'receiver', 55, delivery('north-late', spare, 55,
    [signedReading(moved2, spare, 3, 38)]));
  assert.deepEqual(late.advanced[0].consumed.map((row) => row.position), [3, 4]);
  const crossed = call(['submit', 'receiver', at(56), 'north-over', '-'],
    delivery('north-over', spare, 56, [signedReading(moved2, spare, 5, 51)]), 1);
  assert.equal(crossed.code, 'observed_time');
  const sb = put('south-bulletin', 'publisher', 57, brief({ site: 'inlet', starts: at(50), ends: at(57),
    readings: [ref(south2, 1)], mode: 'complete', note: '南站切离当日通报' }));
  put('south-approval', 'inlet-inspector', 57, { kind: 'review-bulletin', bulletin: sb.bulletin,
    seal: sb.seal, decision: 'approved', note: '南站独立复核' });
  put('south-posted', 'publisher', 57, { kind: 'publish-bulletin', bulletin: sb.bulletin });
  const nb = put('north-bulletin', 'publisher', 58, brief({ starts: at(35), ends: at(49),
    readings: [ref(moved2, 1), ref(moved2, 2), ref(moved2, 3), ref(moved2, 4)], note: '北站切离当日通报' }));
  put('north-approval', 'inspector', 58, { kind: 'review-bulletin', bulletin: nb.bulletin,
    seal: nb.seal, decision: 'approved', note: '北站独立复核' });
  put('north-posted', 'publisher', 58, { kind: 'publish-bulletin', bulletin: nb.bulletin });
  put('north-tail', 'receiver', 60, delivery('north-tail', spare, 60, [signedReading(moved2, spare, 6, 41)]));
  const overdue = call(['submit', 'receiver', at(141), 'north-too-late', '-'],
    delivery('north-too-late', spare, 141, [signedReading(moved2, spare, 5, 40)]), 1);
  assert.equal(overdue.code, 'installation_inactive');
  const sweep = put('sweep-pool', 'inspector', 141, { kind: 'reconcile-expired', site: 'pool' });
  assert.deepEqual(sweep.results, [{ installation: 'oxygen-2', count: 1, advanced: 0 }]);
  const fix = put('north-fix', 'publisher', 142, brief({ starts: at(35), ends: at(49),
    readings: [ref(moved2, 1), ref(moved2, 2), ref(moved2, 3), ref(moved2, 4)],
    predecessor: nb.bulletin, note: '清点截止按实收材料更正' }));
  put('fix-approval', 'inspector', 143, { kind: 'review-bulletin', bulletin: fix.bulletin,
    seal: fix.seal, decision: 'approved', note: '独立复核更正稿' });
  put('fix-posted', 'publisher', 144, { kind: 'publish-bulletin', bulletin: fix.bulletin });
  const superseded = call(['query', 'auditor', at(144), '-'], { view: 'verify',
    args: { packet: call(['query', 'auditor', at(144), '-'], { view: 'packet', args: { bulletin: nb.bulletin } }) } });
  assert.equal(superseded.authentic, true);
  assert.equal(superseded.current, false);
  assert.equal(call(['verify-state', 'auditor']).status, 'consistent');
  const complete = call(['audit', 'auditor']);
  assert.equal(complete.status, 'verified');
  console.log(JSON.stringify({ assembled: received.advanced[0].head, qualified: proposal.count,
    restricted: stopping.affected.length, followup: historical.followupRequired,
    historical: historical.authentic, moved: south2.generation, lateTail: late.advanced[0].head,
    tailRemaining: tail.tail.remaining, events: complete.sequence }));
} finally {
  rmSync(work, { recursive: true, force: true });
}
