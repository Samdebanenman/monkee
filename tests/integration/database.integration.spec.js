import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let db;
let addCoop;
let getCoopsForContract;
let setPush;
let setCoopReport;
let getCoopReport;
let getAllCoopsForSeason;
let linkMembersToCoop;
let getMembersForCoop;
let removePlayersFromCoop;
let upsertContracts;
let ensureMemberRecord;
let updateMemberIgnByInternalId;
let updateMemberActiveByInternalId;
let updateMemberPusheeByInternalId;
let listMembersByPushee;
let getMembersByIgns;
let setAltRelationship;
let getSeasonHelpers;
let getAllSeasons;
let getContractHistoryForMember;
let listInactiveMembers;
let deleteMemberRecords;
let getMemberRecord;

let dbPath;

beforeAll(async () => {
  dbPath = path.join(os.tmpdir(), `monkee-int-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
  process.env.COOPS_DB_PATH = dbPath;

  await import('../../utils/database/schema.js');
  ({ default: db } = await import('../../utils/database/client.js'));

  ({
    addCoop,
    getCoopsForContract,
    setPush,
    setCoopReport,
    getCoopReport,
    getAllCoopsForSeason,
    linkMembersToCoop,
    getMembersForCoop,
    removePlayersFromCoop,
    getSeasonHelpers,
    getAllSeasons,
  } = await import('../../utils/database/coopsRepository.js'));

  ({ upsertContracts } = await import('../../utils/database/contractsRepository.js'));
  ({ getContractHistoryForMember } = await import('../../utils/database/contractHistoryRepository.js'));

  ({
    ensureMemberRecord,
    updateMemberIgnByInternalId,
    updateMemberActiveByInternalId,
    updateMemberPusheeByInternalId,
    listMembersByPushee,
    getMembersByIgns,
    setAltRelationship,
    listInactiveMembers,
    deleteMemberRecords,
    getMemberRecord,
  } = await import('../../utils/database/membersRepository.js'));
});

beforeEach(() => {
  db.exec('DELETE FROM member_coops;');
  db.exec('DELETE FROM coops;');
  db.exec('DELETE FROM members;');
  db.exec('DELETE FROM contracts;');
  db.exec('DELETE FROM meta;');
});

afterAll(() => {
  if (db?.close) {
    db.close();
  }
  if (dbPath && fs.existsSync(dbPath)) {
    fs.rmSync(dbPath, { force: true });
  }
});

describe('integration/database repositories', () => {
  it('lists only inactive members with their stored Discord names', () => {
    const inactive = ensureMemberRecord('111').record;
    const active = ensureMemberRecord('222').record;
    db.prepare('UPDATE members SET discord_name = ? WHERE internal_id = ?').run('Inactive player', inactive.internal_id);
    updateMemberActiveByInternalId(active.internal_id, true);
    expect(listInactiveMembers()).toEqual([{ discord_id: '111', discord_name: 'Inactive player' }]);
    expect(getMemberRecord('222')).not.toBeNull();
  });

  it('hard deletes a batch and all its coop links while retaining other members, coops and alts', () => {
    upsertContracts([{ id: 'c1', name: 'A', release: 100, season: 'fall_2024', egg: 'egg' }]);
    addCoop('c1', 'first', true);
    addCoop('c1', 'second', true);
    const main = ensureMemberRecord('111').record;
    const other = ensureMemberRecord('222').record;
    ensureMemberRecord('333');
    ensureMemberRecord('444');
    setAltRelationship('111', '333');
    linkMembersToCoop('c1', 'first', ['111', '222', '333', '444']);
    linkMembersToCoop('c1', 'second', ['111', '222', '333', '444']);

    expect(deleteMemberRecords([main, other]).removed).toEqual([main, other]);
    expect(getMemberRecord('111')).toBeNull();
    expect(getMemberRecord('222')).toBeNull();
    expect(getMemberRecord('333').main_id).toBeNull();
    expect(getMemberRecord('444')).not.toBeNull();
    expect(getMembersForCoop('c1', 'first')).toEqual(['333', '444']);
    expect(getMembersForCoop('c1', 'second')).toEqual(['333', '444']);
    expect(getCoopsForContract('c1')).toEqual(['first', 'second']);
    expect(db.prepare('SELECT COUNT(*) AS count FROM member_coops WHERE member_id IN (?, ?)')
      .get(main.internal_id, other.internal_id).count).toBe(0);
  });

  it('does not delete a member record recreated while confirmations were pending', () => {
    const original = ensureMemberRecord('111').record;
    deleteMemberRecords([original]);
    const replacement = ensureMemberRecord('111').record;
    expect(replacement.internal_id).not.toBe(original.internal_id);
    expect(deleteMemberRecords([original])).toEqual({ removed: [], skipped: [original] });
    expect(getMemberRecord('111').internal_id).toBe(replacement.internal_id);
  });

  it('rolls back the entire batch and its coop links when one deletion fails', () => {
    upsertContracts([{ id: 'c1', name: 'A', release: 100, season: 'fall_2024', egg: 'egg' }]);
    addCoop('c1', 'coopA', true);
    linkMembersToCoop('c1', 'coopA', ['111', '222']);
    const members = ['111', '222'].map(id => getMemberRecord(id));
    db.exec(`CREATE TEMP TRIGGER reject_member_delete BEFORE DELETE ON members
      WHEN OLD.discord_id = '222' BEGIN SELECT RAISE(ABORT, 'deletion rejected'); END;`);
    try {
      expect(() => deleteMemberRecords(members)).toThrow('deletion rejected');
      expect(getMemberRecord('111')).not.toBeNull();
      expect(getMemberRecord('222')).not.toBeNull();
      expect(getMembersForCoop('c1', 'coopA')).toEqual(['111', '222']);
    } finally {
      db.exec('DROP TRIGGER reject_member_delete;');
    }
  });

  it('does nothing for an empty deletion list', () => {
    ensureMemberRecord('111');
    expect(deleteMemberRecords([])).toEqual({ removed: [], skipped: [] });
    expect(getMemberRecord('111')).not.toBeNull();
  });

  it('creates and updates coops with reports', () => {
    upsertContracts([
      { id: 'c1', name: 'A', release: 100, season: 'fall_2024', egg: 'egg' },
    ]);

    const added = addCoop('c1', 'coopA', true, 'report1');
    expect(added.added).toBe(true);

    expect(getCoopsForContract('c1')).toEqual(['coopA']);

    const pushResult = setPush('c1', 'coopA', false);
    expect(pushResult.updated).toBe(true);

    const reportResult = setCoopReport('c1', 'coopA', 'https://example.test');
    expect(reportResult.updated).toBe(true);
    expect(getCoopReport('c1', 'coopA')).toBe('https://example.test');

    expect(getAllCoopsForSeason('fall_2024')).toEqual([{ contract: 'c1', coop: 'coopA' }]);
  });

  it('links and removes members from coops', () => {
    upsertContracts([{ id: 'c1', name: 'A', release: 100, season: 'fall_2024', egg: 'egg' }]);
    addCoop('c1', 'coopA', true);

    const linkResult = linkMembersToCoop('c1', 'coopA', ['111', '222']);
    expect(linkResult.linked).toBe(2);

    expect(getMembersForCoop('c1', 'coopA')).toEqual(['111', '222']);

    const removed = removePlayersFromCoop('c1', 'coopA', ['111']);
    expect(removed.removed).toBe(1);
    expect(getMembersForCoop('c1', 'coopA')).toEqual(['222']);
  });

  it('updates member igns and queries by ign', () => {
    const { record } = ensureMemberRecord('111');
    const updatedIgn = updateMemberIgnByInternalId(record.internal_id, 'aoo');
    expect(updatedIgn.changes).toBe(1);

    const updatedActive = updateMemberActiveByInternalId(record.internal_id, true);
    expect(updatedActive.changes).toBe(1);

    expect(getMembersByIgns([' aoo '])).toEqual([
      { internal_id: record.internal_id, discord_id: '111', ign: 'aoo' },
    ]);
  });

  it('aggregates season helpers across main and alt members', () => {
    upsertContracts([{ id: 'c1', name: 'A', release: 100, season: 'fall_2024', egg: 'egg' }]);
    addCoop('c1', 'coopA', true);

    const main = ensureMemberRecord('100');
    const alt = ensureMemberRecord('200');

    updateMemberActiveByInternalId(main.record.internal_id, true);
    updateMemberActiveByInternalId(alt.record.internal_id, true);

    const link = setAltRelationship('100', '200');
    expect(link.updated).toBe(true);

    linkMembersToCoop('c1', 'coopA', ['100', '200']);

    const helpers = getSeasonHelpers({ season: 'fall_2024', pushOnly: true, seasonalOnly: true });
    expect(helpers).toHaveLength(1);
    expect(helpers[0].discord_id).toBe('100');
    expect(helpers[0].count).toBe(2);
    expect(helpers[0].breakdown).toHaveLength(2);
  });

  it('reports account counts for only the selected contract across push and regular coops', async () => {
    const { execute } = await import('../../commands/contractreport.js');
    upsertContracts([{ id: 'target', name: 'Target Contract' }]);
    addCoop('target', 'push-coop', true);
    addCoop('target', 'regular-coop', false);
    addCoop('target', 'unlinked-coop', false);
    addCoop('other', 'other-coop', true);

    for (const id of ['100', '200', '300', '400']) {
      const { record } = ensureMemberRecord(id);
      updateMemberActiveByInternalId(record.internal_id, true);
    }
    setAltRelationship('100', '200');
    setAltRelationship('300', '400');
    linkMembersToCoop('target', 'push-coop', ['100', '200']);
    linkMembersToCoop('target', 'regular-coop', ['100', '400']);
    linkMembersToCoop('other', 'other-coop', ['100', '200', '300']);

    const replies = [];
    await execute({
      options: { getString: () => 'target' },
      reply: async payload => replies.push(payload),
    });

    expect(replies).toHaveLength(1);
    expect(replies[0].components[0].toJSON().content).toBe(
      'Everyone who helped in: Target Contract\n<@100> (3) [2 + 1]\n<@300> (1) [0 + 1]\nTotal coops: 3'
    );
    expect(replies[0].allowedMentions.parse).toEqual([]);
  });

  it('stores and clears a member season-pushee assignment', () => {
    const { record } = ensureMemberRecord('111');

    expect(updateMemberPusheeByInternalId(record.internal_id, 'fall_2025').changes).toBe(1);
    expect(listMembersByPushee('fall_2025')).toEqual([
      {
        discord_id: '111',
        discord_name: null,
        ign: null,
        pushee: 'fall_2025',
      },
    ]);

    expect(updateMemberPusheeByInternalId(record.internal_id, null).changes).toBe(1);
    expect(listMembersByPushee('fall_2025')).toEqual([]);
  });

  it('includes alt coops and marks only coops without the main account', () => {
    upsertContracts([{ id: 'c1', name: 'A', release: 100, season: 'fall_2024', egg: 'QUANTUM' }]);
    addCoop('c1', 'shared', false);
    addCoop('c1', 'alt-only', false);

    ensureMemberRecord('100');
    ensureMemberRecord('200');
    expect(setAltRelationship('100', '200').updated).toBe(true);

    linkMembersToCoop('c1', 'shared', ['100', '200']);
    linkMembersToCoop('c1', 'alt-only', ['200']);

    const rows = getContractHistoryForMember('100');
    const shared = rows.find(row => row.coopId === 'shared');
    const altOnly = rows.find(row => row.coopId === 'alt-only');

    expect(shared).toMatchObject({ egg: 'QUANTUM', isAltOnly: false });
    expect(altOnly).toMatchObject({ egg: 'QUANTUM', isAltOnly: true });
  });

  it('returns ordered seasons from contracts', () => {
    upsertContracts([
      { id: 'c1', name: 'A', release: 100, season: 'spring_2024', egg: 'egg' },
      { id: 'c2', name: 'B', release: 200, season: 'fall_2023', egg: 'egg' },
      { id: 'c3', name: 'C', release: 300, season: 'summer_2024', egg: 'egg' },
      { id: 'c4', name: 'D', release: 400, season: 'winter_2024', egg: 'egg' },
      { id: 'c5', name: 'E', release: 500, season: 'fall_2024', egg: 'egg' },
    ]);

    expect(getAllSeasons()).toEqual(['fall_2024', 'summer_2024', 'spring_2024', 'winter_2024', 'fall_2023']);
  });
});
