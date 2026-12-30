// 신청자의 직업과 특성으로 버프와 디버프가 채워졌는지 계산합니다.
// 적용 범위는 블리자드의 포에버 베타 개발 노트(2026-10-15)를 따릅니다. 이때 전투의 외침, 정조준 오라, 무리의 우두머리,
// 달빛야수 오라, 질풍·바람의 은총·힘의 토템이 공격대 전체로 바뀌었습니다. 게임이 바뀌면 이 파일만 고치면 됩니다.
import { CLASSES, headcount, lineup } from './rules.js';

// by: 줄 수 있는 직업 번호, 특성이 필요하면 "직업:특성".
// icon: assets/buffs의 그림 이름. wowhead와 같은 이름을 씁니다.
// one: 한 사람이 동시에 하나만 쓸 수 있는 묶음. 묶음에 든 수보다 사람이 적으면 "택일"로 표시합니다.
export const BUFFS = [
  { title: '공격대 버프', short: '공격대', list: [
    { name: '왕의 축복', icon: 'spell_magic_magearmor', by: ['2'], one: '축복' },
    { name: '힘의 축복', icon: 'spell_holy_fistofjustice', by: ['2'], one: '축복' },
    { name: '지혜의 축복', icon: 'spell_holy_sealofwisdom', by: ['2'], one: '축복' },
    { name: '신의 권능: 인내', icon: 'spell_holy_wordfortitude', by: ['5'] },
    { name: '천상의 정신', icon: 'spell_holy_divinespirit', by: ['5'] },
    { name: '야생의 징표', icon: 'spell_nature_regeneration', by: ['11'] },
    { name: '신비한 지능', icon: 'spell_holy_magicalsentry', by: ['8'] },
    { name: '전투의 외침', icon: 'ability_warrior_battleshout', by: ['1'] },
    { name: '질풍의 토템', icon: 'spell_nature_windfury', by: ['7'], one: '바람 토템' },
    { name: '바람의 은총 토템', icon: 'spell_nature_invisibilitytotem', by: ['7'], one: '바람 토템' },
    { name: '힘의 토템', icon: 'spell_nature_earthbindtotem', by: ['7'] },
    { name: '정조준 오라', icon: 'ability_trueshot', by: ['3:사격'] },
    { name: '무리의 우두머리', icon: 'spell_nature_unyeildingstamina', by: ['11:야성'] },
    { name: '달빛야수 오라', icon: 'spell_nature_moonglow', by: ['11:조화'] },
  ] },
  { title: '파티 버프', short: '파티', note: '주는 사람과 같은 파티에만 적용', list: [
    { name: '헌신의 오라', icon: 'spell_holy_devotionaura', by: ['2'] },
    { name: '피의 서약', icon: 'spell_shadow_bloodboil', by: ['9'] },
    { name: '마나샘 토템', icon: 'spell_nature_manaregentotem', by: ['7'], one: '물 토템' },
    { name: '마나 해일 토템', icon: 'spell_frost_summonwaterelemental', by: ['7:복원'], one: '물 토템' },
    { name: '흡혈의 선물', icon: 'spell_shadow_unsummonbuilding', by: ['5:암흑'] },
  ] },
  { title: '적 디버프', short: '디버프', list: [
    { name: '방어구 가르기', icon: 'ability_warrior_sunder', by: ['1'] },
    { name: '요정의 불꽃', icon: 'spell_nature_faeriefire', by: ['11'] },
    { name: '사기의 외침/포효', icon: 'ability_warrior_warcry', by: ['1', '11'] },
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
  return BUFFS.map((g) => {
    const list = g.list.map((b) => {
      const count = people.filter((s) => gives(s, b.by)).length;
      const rivals = b.one ? g.list.filter((x) => x.one === b.one) : [b];
      // 특성이 필요한 쪽은 낼 수 있는 사람이 적으므로, 묶음 전체를 낼 수 있는 사람 수로 따집니다.
      const pool = people.filter((s) => rivals.some((x) => gives(s, x.by))).length;
      const open = rivals.filter((x) => people.some((s) => gives(s, x.by))).length;
      return { ...b, count, pool, state: !count ? 'none' : pool < open ? 'pick' : 'ok' };
    });
    // 동시에 채울 수 있는 개수. 택일 묶음은 낼 수 있는 사람 수만큼만 셉니다.
    const picks = new Map(list.filter((b) => b.state === 'pick').map((b) => [b.one, b.pool]));
    const filled = list.filter((b) => b.state === 'ok').length + [...picks.values()].reduce((a, n) => a + n, 0);
    return { ...g, list, filled };
  });
}

// 줄 수 있는 직업을 { color, text } 목록으로 돌려줍니다.
export const giversOf = (by) => by.map((k) => {
  const [classId, spec] = k.split(':');
  return { color: CLASSES[classId].color, text: (spec ? spec + ' ' : '') + CLASSES[classId].name };
});
