import { choice, lookup, note, object, own, page, requireValue, time } from '../../lib/shape.mjs';
import { installationOf, instrumentOf } from './installations.mjs';
import { siteOf, staff } from './sites.mjs';
import { missingPositions } from '../transport/retention.mjs';

const inventoryLimit = 7 * 86400000;

export function transferOf(state, key) {
  return lookup(state.transfers, key, 'transfer', '移站交割单');
}

export function transferFor(state, installation) {
  return Object.values(state.transfers).find((row) => row.installation === installation) ?? null;
}

export function transferStatus(transfer) {
  if (transfer.successor) return 'moved';
  if (transfer.effective) return 'effective';
  if (transfer.release && !transfer.acceptance) return 'release-confirmed';
  if (transfer.acceptance && !transfer.release) return 'acceptance-confirmed';
  return 'announced';
}

export function proposeTransfer(state, actor, raw, ctx) {
  object(raw, ['kind', 'installation', 'site', 'cutover', 'inventoryBy', 'note']);
  const install = installationOf(state, raw.installation);
  staff(state, actor, 'registrar', install.site);
  const target = siteOf(state, raw.site);
  requireValue(target.id !== install.site && target.channels.includes(install.channel),
    'transfer_site', '移站目标点位不符或缺少对应指标');
  requireValue(install.closure === null && ctx.now < install.ends &&
    instrumentOf(state, install.instrument).latest === install.id,
  'transfer_installation', '原安装已收尾或已交割，不能安排移站');
  requireValue(!transferFor(state, install.id), 'transfer_exists', '该安装已有移站交割单');
  const cutover = time(raw.cutover);
  const inventoryBy = time(raw.inventoryBy);
  requireValue(ctx.now <= cutover && cutover < install.ends,
    'transfer_cutover', '现场切离时刻须在办理之后且不超出原安装有效期');
  requireValue(cutover < inventoryBy && inventoryBy - cutover <= inventoryLimit,
    'transfer_inventory', '原站清点截止须晚于现场切离且期限不得过长');
  const record = { id: ctx.id, installation: install.id, instrument: install.instrument,
    from: install.site, to: target.id, cutover, inventoryBy, note: note(raw.note),
    proposer: actor, proposedAt: ctx.now, release: null, acceptance: null, effective: null, successor: null };
  state.transfers[record.id] = record;
  return { transfer: record.id, installation: install.id, from: record.from, to: record.to,
    cutover, inventoryBy, status: 'announced' };
}

export function confirmTransfer(state, actor, raw, ctx) {
  object(raw, ['kind', 'transfer', 'side', 'note']);
  const transfer = transferOf(state, raw.transfer);
  const side = choice(raw.side, ['release', 'acceptance']);
  requireValue(!transfer.successor, 'transfer_done', '移站已完成，不能再确认');
  requireValue(actor !== transfer.proposer, 'transfer_independence', '移站确认须独立于发起人');
  requireValue(!transfer[side], 'transfer_confirmed', '该侧已经确认过');
  const other = side === 'release' ? transfer.acceptance : transfer.release;
  requireValue(other?.actor !== actor, 'transfer_independence', '两站确认须由不同人员办理');
  const install = installationOf(state, transfer.installation);
  if (side === 'release') {
    staff(state, actor, 'inspector', transfer.from);
    const tail = missingPositions(state, install, 24);
    transfer.release = { actor, at: ctx.now, note: note(raw.note),
      tail: { head: install.head, missing: tail.slots, waiting: tail.waiting } };
  } else {
    staff(state, actor, 'inspector', transfer.to);
    transfer.acceptance = { actor, at: ctx.now, note: note(raw.note) };
  }
  if (transfer.release && transfer.acceptance && !transfer.effective) {
    requireValue(install.closure === null, 'transfer_installation', '原安装已收尾，不能完成交割');
    transfer.effective = { at: ctx.now };
    install.closure = { mode: 'transfer', at: ctx.now, cutover: transfer.cutover,
      inventoryBy: transfer.inventoryBy, transfer: transfer.id, actor, reason: transfer.note, prior: null };
  }
  return { transfer: transfer.id, side, status: transferStatus(transfer) };
}

export function transferList(state, actor, raw) {
  object(raw, ['site'], ['after', 'limit']);
  const site = siteOf(state, raw.site);
  staff(state, actor, ['inspector', 'receiver', 'publisher', 'auditor'], site.id);
  const rows = Object.values(state.transfers)
    .filter((row) => row.from === site.id || row.to === site.id)
    .map((row) => ({ id: row.id, installation: row.installation, instrument: row.instrument,
      from: row.from, to: row.to, cutover: row.cutover, inventoryBy: row.inventoryBy,
      successor: row.successor, status: transferStatus(row) }));
  return { site: site.id, ...page(rows, raw) };
}

export function transferDetail(state, actor, raw, now) {
  object(raw, ['transfer']);
  const transfer = transferOf(state, raw.transfer);
  const member = lookup(state.registry.team, actor, 'staff', '办理人员');
  requireValue(['inspector', 'receiver', 'publisher', 'auditor'].includes(member.role) &&
    (member.sites.includes(transfer.from) || member.sites.includes(transfer.to)),
  'role_scope', '职责或点位范围不符');
  const install = installationOf(state, transfer.installation);
  const frames = state.frames[install.id];
  const tail = transfer.release ? { ...transfer.release.tail,
    remaining: transfer.release.tail.missing.filter((position) => !own(frames, String(position))) } : null;
  return { ...transfer, status: transferStatus(transfer),
    inventoryOpen: transfer.effective ? now <= transfer.inventoryBy : null, tail,
    gaps: missingPositions(state, install, 24),
    pending: Object.values(frames).filter((row) => row.phase === 'pending').length };
}
