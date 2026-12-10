import { readFileSync, existsSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const read = p => JSON.parse(readFileSync(new URL('../'+p, import.meta.url), 'utf8'));
const required = [
  'index.html','assets/css/site.css','assets/js/app.js',
  'data/products.json','data/pricing-options.json','data/schedule-groups.json',
  'data/trainers.json','data/faq.json','data/training-programs.json',
  'data/seo-pages.json','data/content-plan.json','data/analytics-event-catalog.json'
];
for (const path of required) assert.ok(existsSync(new URL('../'+path, import.meta.url)), 'Missing '+path);

const products=read('data/products.json');
const prices=read('data/pricing-options.json');
const schedule=read('data/schedule-groups.json');
const faq=read('data/faq.json');
assert.equal(products.length,5);
assert.deepEqual(products.map(p=>p.product_id).sort(),['P1','P2','P3','P4','P5']);
assert.ok(prices.some(p=>p.product_id==='P1' && p.amount===4500 && p.currency==='RUB'));
assert.ok(prices.some(p=>p.product_id==='P2' && p.amount===3600 && p.currency==='CNY'));
assert.equal(schedule.length,2);
assert.ok(faq.length>=10);
const app=readFileSync(new URL('../assets/js/app.js',import.meta.url),'utf8');
for (const route of ['home','classes','china','camp','merch','individual','gallery','faq','contacts','workspace']) {
  assert.ok(app.includes(route),'Missing route '+route);
}
for (const feature of ['leads','students','memberships','attendance','trainingPrograms','analyticsEvents','seoPages','contentPlan']) {
  assert.ok(app.includes(feature),'Missing workspace feature '+feature);
}
assert.ok(app.includes('localStorage'));
assert.ok(app.includes('/api/leads'));
console.log(`PASS: ${required.length} files present; P1–P5, prices, schedule, FAQ, public routes and workspace modules verified.`);
