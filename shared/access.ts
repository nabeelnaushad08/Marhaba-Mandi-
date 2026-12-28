// Who may do what. Each kind of login starts with these, and the owner can switch single ones on or off for one person.
export const PERMS = {
  order: 'Take orders', pay: 'Take payments and print bills', till: 'Open and close the cash drawer', kitchen: 'Use the kitchen screen', soldout: 'Mark dishes as sold out',
  discount: 'Give a discount by hand', cancel: 'Cancel dishes already sent to the kitchen, and whole orders', refund: 'Give money back, and cancel a paid bill', correct: 'Correct a paid bill, how it was paid, or bring back a cancelled order',
  online: 'See online orders and deliveries, check payments and send riders', deliver: 'Deliver orders with the rider page',
  customers: 'See and change customers', messages: 'Send WhatsApp messages', reserve: 'Take reservations',
  menu: 'Change the menu, prices and offers', expenses: 'Write down expenses', reports: 'See sales and reports', settings: 'Change settings and staff',
} as const;
export type Perm = keyof typeof PERMS;
export type Role = 'owner' | 'manager' | 'cashier' | 'waiter' | 'kitchen' | 'rider';
export const ROLES: Record<Role, { name: string; about: string; perms: Perm[] }> = {
  owner: { name: 'Owner', about: 'Sees and changes everything', perms: Object.keys(PERMS) as Perm[] },
  manager: { name: 'Manager', about: 'Runs the restaurant, but cannot change owners', perms: Object.keys(PERMS) as Perm[] },
  cashier: { name: 'Cashier', about: 'Takes orders and payments at the counter', perms: ['order', 'pay', 'till', 'soldout', 'customers', 'reserve', 'expenses', 'online'] },
  waiter: { name: 'Waiter', about: 'Takes orders at the table with a tablet', perms: ['order', 'reserve'] },
  kitchen: { name: 'Kitchen', about: 'Sees what to cook and says when it is ready', perms: ['kitchen', 'soldout'] },
  rider: { name: 'Rider', about: 'Delivers orders with their phone and sees nothing else', perms: ['deliver'] },
};
export function permsFor(role: Role, own: Partial<Record<Perm, number>>): Perm[] {
  if (role === 'owner') return ROLES.owner.perms;
  return (Object.keys(PERMS) as Perm[]).filter((p) => (own[p] === undefined ? ROLES[role].perms.includes(p) : own[p]));
}
export interface User { id: string; name: string; role: Role; perms: Perm[] }
