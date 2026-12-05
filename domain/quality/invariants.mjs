import { checkInstallation } from '../asset/custody.mjs';
import { installationOf } from '../asset/installations.mjs';
import { auditAll, staff } from '../asset/sites.mjs';
import { bulletinStatus, eligibleFrame, packetOf } from '../bulletin/desk.mjs';
import { checkPacket, verifyFrame } from '../bulletin/verify.mjs';
import { own, requireValue } from '../../lib/shape.mjs';

function noteProblem(problems, section, id, visit) {
  try {
    visit();
  } catch (error) {
    if (!error.code) throw error;
    problems.push({ section, id, code: error.code });
  }
}

function verifyInstall(state, install, problems) {
  noteProblem(problems, 'installation', install.id, () => {
    checkInstallation(state, install);
    const frames = state.frames[install.id];
    requireValue(frames, 'frame_table', '缺少观测序号表');
    const ordered = Object.values(frames).sort((a, b) => a.position - b.position);
    let lastAt = null;
    let head = 0;
    for (const row of ordered) {
      requireValue(row.installation === install.id && row.site === install.site, 'frame_owner', '读数归属不同');
      if (row.position === head + 1 && row.phase !== 'pending') head = row.position;
      requireValue(row.position > install.head || row.phase !== 'pending', 'pending_before_head', '已收前缀内仍有待定读数');
      requireValue(row.position <= install.head || row.phase !== 'accepted', 'accepted_after_gap', '断序外出现正式收录读数');
      if (row.phase === 'accepted') {
        requireValue(lastAt === null || row.observed >= lastAt, 'observed_order', '已收录的现场时间倒退');
        lastAt = row.observed;
      }
    }
    requireValue(head === install.head && lastAt === install.highestObservation,
      'head_progress', '前缀或已收录观测末尾不匹配');
    for (const row of ordered) {
      noteProblem(problems, 'reading', install.id + ':' + row.position, () => verifyFrame(state, row));
    }
  });
}

function verifyPublications(state, actor, problems) {
  for (const bulletin of Object.values(state.bulletins)) {
    noteProblem(problems, 'bulletin', bulletin.id, () => {
      if (bulletin.published) checkPacket(state, actor, { packet: packetOf(bulletin) });
      if (bulletinStatus(bulletin) === 'published') {
        requireValue(bulletin.items.every((ref) =>
          eligibleFrame(state, state.frames[ref.installation]?.[ref.position]) === 'eligible'),
        'bulletin_unsupported', '简报仍引用不合格读数');
      }
      if (bulletin.predecessor && bulletin.published) {
        const former = own(state.bulletins, bulletin.predecessor);
        requireValue(former?.supersession?.by === bulletin.id, 'bulletin_lineage', '更正未指向真实旧版');
      }
    });
  }
  for (const receipt of Object.values(state.receipts)) {
    noteProblem(problems, 'receipt', receipt.id, () => {
      const bulletin = own(state.bulletins, receipt.bulletin);
      requireValue(bulletin?.published && receipt.at >= bulletin.published.at && receipt.seal === bulletin.seal &&
        (!receipt.closed || receipt.closed.at >= receipt.at), 'receipt_lineage', '签收与已发行记录不符');
      staff(state, receipt.actor, 'receiver', bulletin.site);
    });
  }
}

function verifyTransfers(state, problems) {
  for (const transfer of Object.values(state.transfers)) {
    noteProblem(problems, 'transfer', transfer.id, () => {
      const install = installationOf(state, transfer.installation);
      requireValue(install.instrument === transfer.instrument && install.site === transfer.from &&
        transfer.from !== transfer.to && transfer.cutover < transfer.inventoryBy,
      'transfer_binding', '移站交割单与原安装不符');
      for (const row of Object.values(state.frames[install.id])) {
        requireValue(row.observed < transfer.cutover, 'transfer_attribution', '原安装观测越过现场切离时刻');
      }
      if (transfer.effective) {
        requireValue(transfer.release && transfer.acceptance && transfer.release.actor !== transfer.acceptance.actor,
          'transfer_confirm', '生效移站缺少两站独立确认');
        let closure = install.closure;
        while (closure && closure.mode !== 'transfer') closure = closure.prior ?? null;
        requireValue(closure?.transfer === transfer.id && closure.cutover === transfer.cutover &&
          closure.inventoryBy === transfer.inventoryBy, 'transfer_closure', '原安装交割状态与移站交割单不符');
      }
      if (transfer.successor) {
        const next = installationOf(state, transfer.successor);
        requireValue(next.instrument === transfer.instrument && next.site === transfer.to &&
          next.starts >= transfer.cutover && state.instruments[transfer.instrument]?.latest === next.id,
        'transfer_successor', '新安装与移站交割单不符');
        for (const row of Object.values(state.frames[next.id])) {
          requireValue(row.observed >= transfer.cutover, 'transfer_attribution', '新安装观测早于现场切离时刻');
        }
      }
    });
  }
}

export function verifyState(state, actor) {
  auditAll(state, actor);
  const problems = [];
  for (const install of Object.values(state.installations)) verifyInstall(state, install, problems);
  verifyTransfers(state, problems);
  verifyPublications(state, actor, problems);
  return { status: problems.length ? 'inconsistent' : 'consistent', problems,
    installations: Object.keys(state.installations).length, bulletins: Object.keys(state.bulletins).length };
}
