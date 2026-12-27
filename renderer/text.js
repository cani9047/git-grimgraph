'use strict';
// Every sentence on screen goes through t(). To add a language, fill TEXT with
// { 'English sentence': 'translation' } and keep the {placeholders} as they are.
const TEXT = {};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plain = (s, v = {}) => (TEXT[s] || s).replace(/\{(\w+)\}/g, (_m, k) => v[k] ?? '');
const t = (s, v) => esc(plain(s, v));
const files = n => (n === 1 ? plain('1 file') : plain('{n} files', { n }));
const commitsN = n => (n === 1 ? plain('1 commit') : plain('{n} commits', { n }));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function when(sec, short) {
  const d = new Date(sec * 1000), now = new Date(), hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (days === 0) return short ? plain('Today') : plain('Today') + ' ' + hm;
  if (days === 1) return short ? plain('Yesterday') : plain('Yesterday') + ' ' + hm;
  const day = `${d.getDate()} ${plain(MONTHS[d.getMonth()])}`;
  return d.getFullYear() === now.getFullYear() ? (short ? day : `${day} ${hm}`) : `${day} ${d.getFullYear()}`;
}
function ago(ms) {
  if (!ms) return plain('Not fetched yet');
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return plain('Last fetched just now'); if (m < 60) return m === 1 ? plain('Last fetched 1 minute ago') : plain('Last fetched {m} minutes ago', { m });
  const h = Math.floor(m / 60); return h < 24 ? (h === 1 ? plain('Last fetched 1 hour ago') : plain('Last fetched {h} hours ago', { h })) : plain('Last fetched {d}', { d: when(ms / 1000, true) });
}
// "2 days ago", for lists where the exact time does not matter.
function since(sec) {
  const m = Math.max(0, (Date.now() / 1000 - sec) / 60), one = (n, a, b) => (n === 1 ? plain(a) : plain(b, { n }));
  if (m < 1) return plain('just now'); if (m < 60) return one(Math.floor(m), '1 minute ago', '{n} minutes ago'); if (m < 1440) return one(Math.floor(m / 60), '1 hour ago', '{n} hours ago');
  const d = Math.floor(m / 1440); if (d < 30) return one(d, 'yesterday', '{n} days ago'); const k = Math.floor(d / 30.4) || 1; return k < 12 ? one(k, 'last month', '{n} months ago') : one(Math.floor(k / 12), 'last year', '{n} years ago');
}
