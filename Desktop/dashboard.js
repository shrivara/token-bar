const $ = selector => document.querySelector(selector);
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const money = row => `${row.approximate ? '~' : ''}$${row.cost.toFixed(2)}`;
const hit = row => `${Math.round(100 * row.read / (row.input + row.read + row.write || 1))}%`;
const periods = document.querySelectorAll('nav button');
let period = localStorage.period || 'day';
$('#rolling').checked = localStorage.rolling === 'true';
function refresh() {
  $('#status').textContent = 'Scanning…';
  for (const button of periods) button.setAttribute('aria-pressed', button.textContent.toLowerCase() === period);
  tokenBar.refresh(period, $('#rolling').checked);
}
for (const button of periods) button.onclick = () => {
  localStorage.period = period = button.textContent.toLowerCase();
  refresh();
};
$('#rolling').onchange = () => { localStorage.rolling = $('#rolling').checked; refresh(); };
$('#refresh').onclick = refresh;
$('#quit').onclick = tokenBar.quit;
tokenBar.onFailure(() => { $('#status').textContent = 'Scan failed — retry'; });
tokenBar.onUsage(({ total, buckets, models, errors }) => {
  $('#cost').textContent = money(total);
  $('#input').textContent = compact.format(total.input);
  $('#output').textContent = compact.format(total.output);
  $('#hit').textContent = hit(total);
  $('#warning').textContent = errors.join(' · ');
  $('#empty').hidden = models.length !== 0;
  $('#estimate').hidden = !total.approximate;
  const max = Math.max(...buckets.map(b => b.cost));
  $('#chart').replaceChildren();
  for (const bucket of buckets) {
    const bar = document.createElement('div');
    bar.style.height = `${max ? bucket.cost / max * 100 : 0}%`;
    bar.title = `${bucket.label} · ${money(bucket)}`;
    $('#chart').append(bar);
  }
  $('#axis').replaceChildren(buckets[0].label, document.createElement('span'), buckets.at(-1).label);
  $('tbody').replaceChildren();
  for (const row of models) {
    const tr = $('tbody').insertRow();
    const name = tr.insertCell();
    name.textContent = row.name;
    name.title = row.name;
    const tool = document.createElement('small');
    tool.textContent = row.tool;
    name.append(tool);
    for (const value of [compact.format(row.input), compact.format(row.output), hit(row), money(row)]) {
      tr.insertCell().textContent = value;
    }
  }
  $('#status').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  tokenBar.rendered();
});
refresh();
