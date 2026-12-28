// A first menu to begin with, so the screens are not empty. The prices are examples only: the owner changes them in Menu.
import { type AppEnv, stmt } from './lib';

type Row = [id: string, name: string, name2: string, about: string, picture: string, portions: [string, number][], groups: string[], tags?: string[], station?: string];
const mandi = (q: number): [string, number][] => [['Single', q], ['Half', q * 2 - 100], ['Full', q * 4 - 400]];
const MENU: [id: string, name: string, items: Row[]][] = [
  ['mandi', 'Mandi', [
    ['chicken-mandi', 'Chicken mandi', 'مندي دجاج', 'Smoked long grain rice with slow cooked chicken', 'chicken-mandi', mandi(1500), ['rice', 'sides'], ['popular']],
    ['mutton-mandi', 'Mutton mandi', 'مندي لحم', 'Tender mutton cooked over coals on mandi rice', 'mutton-mandi', mandi(2600), ['rice', 'sides'], ['popular']],
    ['beef-mandi', 'Beef mandi', 'مندي بقر', 'Slow cooked beef on mandi rice', 'beef-mandi', mandi(2000), ['rice', 'sides']],
    ['chicken-madhbi', 'Chicken madhbi', 'مظبي دجاج', 'Chicken grilled on hot stones, served with bread or rice', 'chicken-madhbi', mandi(1600), ['rice', 'sides']],
    ['majlis-platter', 'Majlis family platter', 'صينية المجلس', 'Chicken, mutton and beef on one large tray', 'family-platter', [['For 4', 8500], ['For 6', 12500], ['For 10', 19500]], ['sides'], ['popular']],
  ]],
  ['rice', 'Kabsa and biryani', [
    ['chicken-kabsa', 'Chicken kabsa', 'كبسة دجاج', 'Spiced tomato rice with roasted chicken', 'chicken-kabsa', mandi(1450), ['sides']],
    ['lamb-kabsa', 'Lamb kabsa', 'كبسة لحم', 'Rice with lamb, carrot and raisins', 'lamb-kabsa', mandi(2700), ['sides']],
    ['zurbian', 'Chicken zurbian', 'زربيان', 'Yemeni layered rice with yoghurt and saffron', 'zurbian', [['Single', 1550], ['Half', 3000]], ['sides']],
    ['chicken-biryani', 'Chicken biryani', '', 'With egg, raita and gravy', 'chicken-biryani', [['Regular', 1200], ['Large', 1850]], ['sides'], ['spicy']],
    ['mutton-biryani', 'Mutton biryani', '', 'With egg, raita and gravy', 'mutton-biryani', [['Regular', 2200], ['Large', 3200]], ['sides'], ['spicy']],
  ]],
  ['grill', 'Charcoal grill', [
    ['mixed-grill', 'Mixed grill platter', 'مشاوي مشكلة', 'Tawook, seekh, chops and grilled chicken', 'mixed-grill', [['For 2', 4800], ['For 4', 8900]], [], ['popular']],
    ['shish-tawook', 'Shish tawook', 'شيش طاووق', 'Four skewers of marinated chicken', 'shish-tawook', [['Regular', 1700]], []],
    ['seekh-kebab', 'Beef seekh kebab', 'كباب', 'Three skewers of minced beef', 'seekh-kebab', [['Regular', 1650]], [], ['spicy']],
    ['chicken-tikka', 'Chicken tikka', '', 'Six pieces from the charcoal grill', 'chicken-tikka', [['Regular', 1600]], [], ['spicy']],
    ['lamb-chops', 'Lamb chops', 'ريش غنم', 'Three chops with saffron rice and yoghurt', 'lamb-chops', [['Regular', 4200]], []],
  ]],
  ['curry', 'Curries', [
    ['butter-chicken', 'Butter chicken', '', 'Creamy tomato gravy', 'butter-chicken', [['Regular', 1450]], []],
    ['mutton-masala', 'Mutton masala', '', 'Slow cooked in brown gravy', 'mutton-masala', [['Regular', 2300]], [], ['spicy']],
    ['paneer-masala', 'Paneer butter masala', '', 'Paneer in creamy tomato gravy', 'paneer-masala', [['Regular', 1400]], [], ['veg']],
  ]],
  ['starters', 'Starters and salads', [
    ['hummus', 'Hummus', 'حمص', 'Chickpea dip with olive oil and bread', 'hummus', [['Regular', 850]], [], ['veg']],
    ['mezze', 'Cold mezze platter', 'مزة باردة', 'Five dips with fresh khubz', 'mezze', [['Regular', 2400]], [], ['veg']],
    ['lentil-soup', 'Lentil soup', 'شوربة عدس', 'With lemon and crisp bread', '', [['Regular', 550]], [], ['veg']],
    ['arabic-salad', 'Arabic salad', 'سلطة عربية', 'Cucumber, tomato, parsley and lemon', '', [['Regular', 600]], [], ['veg']],
  ]],
  ['wraps', 'Shawarma and bread', [
    ['chicken-shawarma', 'Chicken shawarma', 'شاورما دجاج', 'With garlic sauce and pickles', 'chicken-shawarma', [['Regular', 850], ['Large', 1150]], ['wrap'], ['popular']],
    ['beef-shawarma', 'Beef shawarma', 'شاورما لحم', 'With tahini and pickles', 'beef-shawarma', [['Regular', 950], ['Large', 1300]], ['wrap']],
    ['falafel-wrap', 'Falafel wrap', 'فلافل', 'With tahini and salad', 'falafel-wrap', [['Regular', 750]], ['wrap'], ['veg']],
    ['khubz', 'Khubz', 'خبز', 'Fresh Arabic bread', 'khubz', [['Two pieces', 200]], [], ['veg']],
    ['butter-naan', 'Butter naan', '', 'From the tandoor', 'butter-naan', [['One', 250]], [], ['veg']],
    ['tandoori-roti', 'Tandoori roti', '', 'Whole wheat, from the tandoor', 'roti', [['One', 180]], [], ['veg']],
  ]],
  ['sweets', 'Desserts', [
    ['kunafa', 'Kunafa with pistachio', 'كنافة', 'Crisp pastry with cream and pistachio', 'kunafa', [['Regular', 1100]], [], ['popular']],
    ['umm-ali', 'Umm Ali', 'أم علي', 'Warm bread pudding with nuts', '', [['Regular', 900]], []],
  ]],
  ['drinks', 'Drinks', [
    ['mint-lime', 'Mint lime', 'ليمون نعناع', 'Blended with ice', 'mint-lime', [['Glass', 550], ['Jug', 1900]], ['sweet'], ['popular'], 'bar'],
    ['lime-juice', 'Fresh lime juice', '', '', 'lime-juice', [['Glass', 400], ['Jug', 1400]], ['sweet'], [], 'bar'],
    ['orange-juice', 'Fresh orange juice', '', '', 'orange-juice', [['Glass', 750]], ['sweet'], [], 'bar'],
    ['strawberry-mojito', 'Strawberry mojito', '', 'No alcohol', 'strawberry-mojito', [['Glass', 850]], [], [], 'bar'],
    ['suleimani', 'Suleimani tea', 'شاي سليماني', 'Black tea with lemon and spice', 'suleimani-tea', [['Glass', 250], ['Pot', 900]], ['sweet'], [], 'bar'],
    ['gahwa', 'Arabic coffee', 'قهوة عربية', 'With dates', 'arabic-coffee', [['Small pot', 1000], ['Large pot', 1800]], [], [], 'bar'],
    ['soft-drink', 'Soft drink', '', '400 ml', '', [['Bottle', 250]], [], [], 'bar'],
    ['water', 'Water', '', '', '', [['500 ml', 100], ['1.5 litre', 200]], [], [], 'bar'],
  ]],
];
const GROUPS: [string, string, number, number, [string, number][]][] = [
  ['rice', 'Kind of rice', 1, 1, [['Mandi rice', 0], ['Spicy rice', 0], ['Half and half', 0]]],
  ['sides', 'Add to it', 0, 6, [['Extra rice', 450], ['Extra chicken piece', 700], ['Dakkus sauce', 100], ['Garlic mayonnaise', 150], ['Raita', 150], ['Fried nuts', 300]]],
  ['wrap', 'Add to it', 0, 4, [['Cheese', 200], ['Extra meat', 350], ['Fries inside', 150], ['Garlic mayonnaise', 100]]],
  ['sweet', 'Sugar', 0, 1, [['Less sugar', 0], ['No sugar', 0]]],
];
const TABLES: [string, string[], number][] = [['Majlis', ['Majlis 1', 'Majlis 2', 'Majlis 3', 'Majlis 4'], 8], ['Main hall', ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'], 4], ['Family room', ['F1', 'F2'], 10]];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export function starter(env: AppEnv): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  GROUPS.forEach(([gid, name, min, max, options]) => out.push(stmt(env, 'INSERT INTO option_groups (id, name, min, max, options) VALUES (?,?,?,?,?)', gid, name, min, max, JSON.stringify(options.map(([n, p]) => ({ id: `${gid}-${slug(n)}`, name: n, price: p * 100 }))))));
  MENU.forEach(([cid, cname, items], c) => {
    out.push(stmt(env, 'INSERT INTO categories (id, name, sort) VALUES (?,?,?)', cid, cname, c));
    items.forEach(([iid, name, name2, about, picture, portions, groups, tags = [], station = 'kitchen'], i) => out.push(stmt(env, 'INSERT INTO items (id, category_id, name, name2, about, picture, portions, groups, station, tags, sort) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      iid, cid, name, name2, about, picture && `/food/${picture}.webp`, JSON.stringify(portions.map(([n, p]) => ({ id: slug(n), name: n, price: p * 100 }))), JSON.stringify(groups), station, JSON.stringify(tags), i)));
  });
  let n = 0;
  for (const [area, names, seats] of TABLES) for (const name of names) out.push(stmt(env, 'INSERT INTO dining_tables (id, name, area, seats, sort) VALUES (?,?,?,?,?)', slug(name), name, area, seats, n++));
  return out;
}
