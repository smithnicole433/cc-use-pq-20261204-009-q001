import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, calibration, moveOrder, proposal, ref, signedReading } from '../demo/sample.mjs';
import { keyPair, seal } from '../lib/proof.mjs';
import { hash } from '../lib/shape.mjs';
import { setup } from './support.mjs';

test('two-station transfer keeps late north readings receivable while south starts on its own proof', (t) => {
  const f = setup(t);
  const north = f.connect('north-desk', 'pool', 1);
  const south = f.connect('south-desk', 'inlet', 2);
  const meter = f.bind('oxygen-north', 'meter-do', 3);
  f.calibrate(meter, 7, { starts: at(8) });
  f.receive('before-handover', north, 17, [
    signedReading(meter, north, 1, 10),
    signedReading(meter, north, 2, 12),
    signedReading(meter, north, 4, 16),
  ]);
  const order = f.put('move-order', 'registrar', 20, moveOrder('oxygen-north'));
  assert.equal(order.status, 'announced');
  const accept = f.put('south-accept', 'inlet-inspector', 21, { kind: 'confirm-transfer',
    transfer: 'move-order', side: 'acceptance', note: '南站具备接收条件' });
  assert.equal(accept.status, 'acceptance-confirmed');
  const release = f.put('north-release', 'inspector', 22, { kind: 'confirm-transfer',
    transfer: 'move-order', side: 'release', note: '北站切离并清点尾件' });
  assert.equal(release.status, 'effective');
  const announced = f.read('transfer', { transfer: 'move-order' }, 22, 'publisher');
  assert.deepEqual(announced.tail, { head: 2, missing: [3], waiting: 1, remaining: [3] });
  assert.equal(announced.inventoryOpen, true);
  assert.equal(f.read('installation', { installation: 'oxygen-north' }, 22).closure.mode, 'transfer');

  const key = keyPair();
  const prospective = f.put('move-south', 'installer', 23, proposal('meter-do', {
    key, site: 'inlet', prior: 'oxygen-north', starts: 30,
  }));
  f.put('move-south-proof', 'installer', 24, { kind: 'prove-installation', proposal: prospective.proposal,
    envelope: seal(key.priv, 'enrollment', 'meter-do', prospective) });
  const moved = f.put('move-south-decide', 'inlet-inspector', 25, { kind: 'decide-installation',
    proposal: prospective.proposal, decision: 'accept', note: '南站独立验收' });
  assert.equal(moved.generation, 2);
  assert.equal(f.read('installation', { installation: moved.installation }, 25).starts, Date.parse(at(30)));
  assert.equal(f.read('transfer', { transfer: 'move-order' }, 25).status, 'moved');
  const movedInst = { ...moved, ...key, channel: 'oxygen' };

  f.put('cal-south', 'inlet-inspector', 30, calibration({ installation: moved.installation },
    { starts: at(30), ends: at(500) }));
  assert.throws(() => f.put('cal-shared', 'inlet-inspector', 30, calibration({ installation: moved.installation },
    { starts: at(500), ends: at(600), reference: hash('合成校准' + 'oxygen-north') })), { code: 'reference_used' });
  assert.throws(() => f.put('cal-north-late', 'inspector', 30,
    calibration(meter, { starts: at(30), ends: at(500), reference: hash('另一份校准') })),
  { code: 'installation_inactive' });

  const southFirst = f.receive('south-first', south, 32, [signedReading(movedInst, south, 1, 31)]);
  assert.deepEqual(southFirst.advanced[0].consumed.map((row) => [row.position, row.quality]), [[1, 'eligible']]);
  const late = f.receive('north-late', north, 35, [signedReading(meter, north, 3, 14)]);
  assert.deepEqual(late.advanced[0].consumed.map((row) => [row.position, row.quality]), [[3, 'eligible'], [4, 'eligible']]);
  const rows = f.read('readings', { installation: 'oxygen-north' }, 35).items;
  assert.deepEqual(rows.map((row) => row.calibration), ['cal-oxygen-north', 'cal-oxygen-north', 'cal-oxygen-north', 'cal-oxygen-north']);
  assert.throws(() => f.receive('north-over', north, 35, [signedReading(meter, north, 5, 31)]), { code: 'observed_time' });
  assert.throws(() => f.receive('south-early', south, 35, [signedReading(movedInst, south, 2, 29)]), { code: 'observed_time' });
  assert.throws(() => f.receive('relabel', south, 35, [signedReading(meter, north, 5, 18)]), { code: 'observation_binding' });

  const sb = f.draft('south-bulletin', 40, [{ installation: moved.installation, position: 1 }],
    { site: 'inlet', starts: at(30), ends: at(40), mode: 'complete' });
  f.approve(sb, 41, 'inlet-inspector');
  f.publish(sb, 42);
  const nb = f.draft('north-bulletin', 43, [ref(meter, 1), ref(meter, 2), ref(meter, 3), ref(meter, 4)],
    { starts: at(8), ends: at(24), mode: 'partial' });
  f.approve(nb, 44);
  f.publish(nb, 45);
  assert.deepEqual(f.read('transfer', { transfer: 'move-order' }, 45, 'publisher').tail.remaining, []);
  assert.equal(f.read('transfers', { site: 'inlet' }, 45, 'publisher').items[0].status, 'moved');

  f.receive('north-tail', north, 50, [signedReading(meter, north, 6, 20)]);
  assert.deepEqual(f.read('gaps', { installation: 'oxygen-north' }, 51, 'publisher').slots, [5]);
  f.put('tail-inquiry', 'inspector', 51, { kind: 'investigate-gap', installation: 'oxygen-north',
    from: 5, to: 7, reason: '清点尾件范围' });
  assert.throws(() => f.put('early-close', 'auditor', 60,
    { kind: 'close-gap', investigation: 'tail-inquiry', note: '提前结案' }), { code: 'gap_close' });
  const boundary = f.receive('north-boundary', north, 120, [signedReading(meter, north, 7, 22)]);
  assert.equal(boundary.saved.length, 1);
  assert.throws(() => f.receive('north-too-late', north, 121, [signedReading(meter, north, 5, 18)]),
    { code: 'installation_inactive' });
  const sweep = f.put('sweep', 'inspector', 121, { kind: 'reconcile-expired', site: 'pool' });
  assert.deepEqual(sweep.results, [{ installation: 'oxygen-north', count: 2, advanced: 0 }]);
  assert.equal(f.read('readings', { installation: 'oxygen-north' }, 121).items.at(-1).quality,
    'transfer-inventory-elapsed');
  assert.equal(f.put('tail-closed', 'auditor', 122,
    { kind: 'close-gap', investigation: 'tail-inquiry', note: '清点截止按实收结案' }).disposition,
  'transfer-inventory-elapsed');

  const fix = f.draft('north-fix', 122, [ref(meter, 1), ref(meter, 2), ref(meter, 3), ref(meter, 4)],
    { starts: at(8), ends: at(24), mode: 'partial', predecessor: nb.bulletin, note: '清点截止按实收材料更正' });
  f.approve(fix, 123);
  f.publish(fix, 124);
  assert.equal(f.read('bulletin', { bulletin: nb.bulletin }, 124).status, 'superseded');
  const oldPacket = f.read('packet', { bulletin: nb.bulletin }, 124);
  const historical = f.read('verify', { packet: oldPacket }, 124);
  assert.equal(historical.authentic, true);
  assert.equal(historical.current, false);
  const diff = f.read('compare', { former: nb.bulletin, later: fix.bulletin }, 124);
  assert.equal(diff.retained.length, 4);
  assert.equal(f.read('transfer', { transfer: 'move-order' }, 124, 'publisher').inventoryOpen, false);
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('transfer order requires two independent station confirmations before the successor enrolls', (t) => {
  const f = setup(t);
  const north = f.connect('north-desk', 'pool', 1);
  f.connect('south-desk', 'inlet', 2);
  const meter = f.bind('oxygen-north', 'meter-do', 3);
  f.calibrate(meter, 7, { starts: at(8) });
  assert.throws(() => f.put('bad-role', 'installer', 10, moveOrder('oxygen-north')), { code: 'role_scope' });
  assert.throws(() => f.put('bad-time', 'registrar', 10, moveOrder('oxygen-north', { cutover: at(9) })),
    { code: 'transfer_cutover' });
  assert.throws(() => f.put('bad-inventory', 'registrar', 10, moveOrder('oxygen-north', { inventoryBy: at(30) })),
    { code: 'transfer_inventory' });
  assert.throws(() => f.put('bad-site', 'registrar', 10, moveOrder('oxygen-north', { site: 'pool' })),
    { code: 'transfer_site' });
  f.put('order', 'registrar', 10, moveOrder('oxygen-north'));
  assert.throws(() => f.put('order-again', 'registrar', 11, moveOrder('oxygen-north')), { code: 'transfer_exists' });
  assert.throws(() => f.put('self-confirm', 'registrar', 11,
    { kind: 'confirm-transfer', transfer: 'order', side: 'release', note: '自我确认' }),
  { code: 'transfer_independence' });
  f.put('accept', 'inspector', 11, { kind: 'confirm-transfer', transfer: 'order', side: 'acceptance', note: '南站确认' });
  assert.throws(() => f.put('both', 'inspector', 12,
    { kind: 'confirm-transfer', transfer: 'order', side: 'release', note: '同一人确认' }),
  { code: 'transfer_independence' });
  assert.throws(() => f.put('wrong-side', 'inlet-inspector', 12,
    { kind: 'confirm-transfer', transfer: 'order', side: 'release', note: '越权确认' }), { code: 'role_scope' });

  const key = keyPair();
  const early = f.put('early', 'installer', 13, proposal('meter-do', {
    key, site: 'inlet', prior: 'oxygen-north', starts: 30,
  }));
  f.put('early-proof', 'installer', 14, { kind: 'prove-installation', proposal: early.proposal,
    envelope: seal(key.priv, 'enrollment', 'meter-do', early) });
  assert.throws(() => f.put('early-decide', 'inlet-inspector', 15, { kind: 'decide-installation',
    proposal: early.proposal, decision: 'accept', note: '提前验收' }), { code: 'installation_overlap' });
  f.put('early-return', 'inlet-inspector', 16, { kind: 'decide-installation', proposal: early.proposal,
    decision: 'return', note: '交割未生效退回' });
  const strayKey = keyPair();
  const stray = f.put('stray', 'installer', 17, proposal('meter-do', {
    key: strayKey, site: 'pool', prior: 'oxygen-north', starts: 40,
  }));
  f.put('stray-proof', 'installer', 18, { kind: 'prove-installation', proposal: stray.proposal,
    envelope: seal(strayKey.priv, 'enrollment', 'meter-do', stray) });
  assert.throws(() => f.receive('late-guard', north, 31, [signedReading(meter, north, 1, 31)]),
    { code: 'observed_time' });
  const release = f.put('release', 'pool-inspector', 32,
    { kind: 'confirm-transfer', transfer: 'order', side: 'release', note: '北站交割确认' });
  assert.equal(release.status, 'effective');
  f.receive('late-arrival', north, 33, [signedReading(meter, north, 1, 29)]);
  assert.throws(() => f.put('stray-decide', 'inspector', 34, { kind: 'decide-installation',
    proposal: stray.proposal, decision: 'accept', note: '点位不符' }), { code: 'transfer_order' });
  f.put('stray-return', 'inspector', 35, { kind: 'decide-installation', proposal: stray.proposal,
    decision: 'return', note: '退回点位不符的申请' });
  const realKey = keyPair();
  const real = f.put('real', 'installer', 36, proposal('meter-do', {
    key: realKey, site: 'inlet', prior: 'oxygen-north', starts: 40,
  }));
  f.put('real-proof', 'installer', 37, { kind: 'prove-installation', proposal: real.proposal,
    envelope: seal(realKey.priv, 'enrollment', 'meter-do', real) });
  const moved = f.put('real-decide', 'inlet-inspector', 38, { kind: 'decide-installation',
    proposal: real.proposal, decision: 'accept', note: '按交割单验收' });
  assert.equal(moved.generation, 2);
  assert.equal(f.read('transfers', { site: 'pool' }, 38, 'publisher').items[0].status, 'moved');
  assert.equal(f.read('transfers', { site: 'inlet' }, 38).items[0].successor, moved.installation);
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('successor cannot start before the recorded cutover and transfer closure stays terminal', (t) => {
  const f = setup(t);
  const north = f.connect('north-desk', 'pool', 1);
  f.connect('south-desk', 'inlet', 2);
  const meter = f.bind('oxygen-north', 'meter-do', 3);
  f.calibrate(meter, 7, { starts: at(8) });
  f.put('order', 'registrar', 10, moveOrder('oxygen-north', { cutover: at(40), inventoryBy: at(100) }));
  f.put('accept', 'inlet-inspector', 11, { kind: 'confirm-transfer', transfer: 'order', side: 'acceptance', note: '南站确认' });
  f.put('release', 'inspector', 12, { kind: 'confirm-transfer', transfer: 'order', side: 'release', note: '北站确认' });
  const key = keyPair();
  const early = f.put('early', 'installer', 13, proposal('meter-do', {
    key, site: 'inlet', prior: 'oxygen-north', starts: 35,
  }));
  f.put('early-proof', 'installer', 14, { kind: 'prove-installation', proposal: early.proposal,
    envelope: seal(key.priv, 'enrollment', 'meter-do', early) });
  assert.throws(() => f.put('early-decide', 'inlet-inspector', 15, { kind: 'decide-installation',
    proposal: early.proposal, decision: 'accept', note: '提前接手' }), { code: 'transfer_cutover' });
  assert.throws(() => f.put('retire', 'inspector', 16, { kind: 'close-installation',
    installation: 'oxygen-north', mode: 'retire', reason: '试图改退役' }), { code: 'closed_installation' });
  f.receive('one', north, 21, [signedReading(meter, north, 1, 20)]);
  const item = f.draft('nb', 22, [ref(meter, 1)], { starts: at(8), ends: at(21), mode: 'partial' });
  f.approve(item, 23);
  f.publish(item, 24);
  const suspect = f.put('suspect', 'inspector', 25, { kind: 'close-installation',
    installation: 'oxygen-north', mode: 'suspect', reason: '核实仪器出处' });
  assert.deepEqual(suspect.affected, [item.bulletin]);
  assert.equal(f.read('installation', { installation: 'oxygen-north' }, 25).closure.prior.mode, 'transfer');
  const moved = f.put('decide', 'inlet-inspector', 41, { kind: 'decide-installation',
    proposal: early.proposal, decision: 'accept', note: '按期接手' });
  assert.equal(f.read('installation', { installation: moved.installation }, 41).starts, Date.parse(at(41)));
  assert.equal(f.db.verify('auditor').status, 'consistent');
});
