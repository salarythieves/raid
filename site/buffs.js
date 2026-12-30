// 신청자의 직업과 특성으로 버프와 디버프가 채워졌는지 계산합니다.
// 이름과 적용 범위는 2026-12-30에 wowhead의 포에버 기술 설명(wowhead.com/forever/ko/spell=번호)과
// 블리자드 API(static-forever-kr)에서 하나씩 확인했습니다. 설명에 "파티원 또는 공격대원"이 있으면 공격대, "파티원"만 있으면 파티입니다.
// 게임이 바뀌면 이 파일만 고치면 됩니다.
import { CLASSES, headcount, lineup } from './rules.js';

// by: 줄 수 있는 직업 번호, 특성이 필요하면 "직업:특성".
// icon: assets/buffs의 그림 이름. wowhead와 같은 이름을 씁니다.
// one: 한 사람이 동시에 하나만 쓸 수 있는 묶음. 사람이 모자라면 "힘의 축복 또는 지혜의 축복"처럼 한 칸에 묶어 보여 줍니다.
// first: 묶음에서 늘 먼저 채우는 것. 성기사가 한 명이면 왕의 축복입니다.
// or: 같은 효과를 내는 다른 직업의 기술. 앞의 것을 줄 사람이 없을 때 대신 보여 줍니다.
export const BUFFS = [
  { title: '공격대 버프', short: '공격대', list: [
    { name: '왕의 축복', icon: 'spell_magic_magearmor', by: ['2'], one: '축복', first: true },
    { name: '힘의 축복', icon: 'spell_holy_fistofjustice', by: ['2'], one: '축복' },
    { name: '지혜의 축복', icon: 'spell_holy_sealofwisdom', by: ['2'], one: '축복' },
    { name: '신의 권능: 인내', icon: 'spell_holy_wordfortitude', by: ['5'] },
    { name: '천상의 정신', icon: 'spell_holy_divinespirit', by: ['5'] },
    { name: '야생의 징표', icon: 'spell_nature_regeneration', by: ['11'] },
    { name: '신비한 지능', icon: 'spell_holy_magicalsentry', by: ['8'] },
    { name: '전투의 외침', icon: 'ability_warrior_battleshout', by: ['1'] },
    { name: '질풍의 토템', icon: 'spell_nature_windfury', by: ['7'], one: '바람 토템' },
    { name: '은총의 토템', icon: 'spell_nature_invisibilitytotem', by: ['7'], one: '바람 토템' },
    { name: '대지력 토템', icon: 'spell_nature_earthbindtotem', by: ['7'] },
    { name: '정조준 오라', icon: 'ability_trueshot', by: ['3:사격'] },
    { name: '무리의 우두머리', icon: 'spell_nature_unyeildingstamina', by: ['11:야성'] },
    { name: '달빛야수 오라', icon: 'spell_nature_moonglow', by: ['11:조화'] },
  ] },
  { title: '파티 버프', short: '파티', note: '주는 사람과 같은 파티에만 적용', list: [
    { name: '기원의 오라', icon: 'spell_holy_devotionaura', by: ['2'] },
    { name: '피의 서약', icon: 'spell_shadow_bloodboil', by: ['9'] },
    { name: '마나샘 토템', icon: 'spell_nature_manaregentotem', by: ['7'], one: '물 토템' },
    { name: '마나 해일 토템', icon: 'spell_frost_summonwaterelemental', by: ['7:복원'], one: '물 토템' },
    { name: '흡혈의 선물', icon: 'spell_shadow_unsummonbuilding', by: ['5:암흑'] },
  ] },
  { title: '적 디버프', short: '디버프', list: [
    { name: '방어구 가르기', icon: 'ability_warrior_sunder', by: ['1'] },
    { name: '요정의 불꽃', icon: 'spell_nature_faeriefire', by: ['11'] },
    { name: '사기의 외침', icon: 'ability_warrior_warcry', by: ['1'], or: { name: '위협의 포효', icon: 'ability_druid_demoralizingroar', by: ['11'] } },
    { name: '천둥벼락', icon: 'spell_nature_thunderclap', by: ['1'] },
    { name: '원소의 저주', icon: 'spell_shadow_chilltouch', by: ['9'], one: '저주' },
    { name: '무모함의 저주', icon: 'spell_shadow_unholystrength', by: ['9'], one: '저주' },
    { name: '사냥꾼의 징표', icon: 'ability_hunter_snipershot', by: ['3'] },
    { name: '지혜의 심판', icon: 'spell_holy_righteousnessaura', by: ['2'], one: '심판' },
    { name: '빛의 심판', icon: 'spell_holy_healingaura', by: ['2'], one: '심판' },
  ] },
];

// 자리를 얻은 사람과 전체 인원에 드는 미확정 신청을 셉니다. 미확정이면 고른 특성이 모두 조건에 맞을 때만 셉니다.
export function buffsOf(raid) {
  const people = [...Object.values(lineup(raid)).flatMap((l) => l.in), ...headcount(raid).open];
  const gives = (s, by) => by.some((k) => {
    const [classId, spec] = k.split(':');
    return s.classId === Number(classId) && (!spec || (s.spec ? [s.spec] : s.specs).every((n) => n === spec));
  });
  const count = (by) => people.filter((s) => gives(s, by)).length;
  return BUFFS.map((g) => {
    const cells = [];
    const done = new Set();
    for (const b of g.list) {
      if (!b.one) {
        const alt = !count(b.by) && b.or;
        const use = alt && count(alt.by) ? alt : b;
        cells.push({ on: count(use.by) > 0, items: [use], by: use === b && alt ? [...b.by, ...alt.by] : use.by });
        continue;
      }
      if (done.has(b.one)) continue;
      done.add(b.one);
      const group = g.list.filter((x) => x.one === b.one);
      let hands = people.filter((s) => group.some((x) => gives(s, x.by))).length;
      const cell = (x, on) => cells.push({ on, items: [x], by: x.by });
      const rest = group.filter((x) => {
        if (!x.first) return true;
        cell(x, hands > 0);
        hands = Math.max(0, hands - 1);
        return false;
      });
      const can = rest.filter((x) => hands && count(x.by));
      // 줄 사람이 모자라면 한 칸에 묶습니다. 지금은 묶음마다 고를 것이 둘이라 한 명이 하나를 고르는 경우뿐입니다.
      if (hands < can.length) cells.push({ on: true, items: can, by: can[0].by });
      for (const x of rest) if (hands >= can.length || !can.includes(x)) cell(x, can.includes(x));
    }
    return { ...g, cells, total: g.list.length, filled: cells.filter((c) => c.on).length };
  });
}

// 줄 수 있는 직업 이름
export const giverText = (by) => by.map((k) => {
  const [classId, spec] = k.split(':');
  return (spec ? spec + ' ' : '') + CLASSES[classId].name;
}).join(', ');
