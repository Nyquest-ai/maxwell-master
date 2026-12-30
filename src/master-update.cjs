'use strict';
// Maxwell Master's own updates (M1, docs/MASTER.md): the newest master-v<x.y.z>-rc.<n>
// pre-release on GitHub, compared with the preview this build is (maxwellLabel in its
// package.json), from Master's own repository (EDITIONS.master.home). Master only tells you and links the release; you download it yourself,
// because a preview replaces the program that is changing your repository.
const LABEL = /^master-v(\d+)\.(\d+)\.(\d+)-rc\.(\d{1,3})$/;
const parts = tag => { const m = LABEL.exec(String(tag || '')); return m ? m.slice(1).map(Number) : null; };
function newer(a, b) {
  for (let i = 0; i < 4; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}
// releases: GitHub's list (newest first). current: '1.2.0-rc.1' or a plain version.
function pick(releases, current) {
  const mine = parts('master-v' + (/-rc\.\d+$/.test(String(current)) ? current : current + '-rc.0'));
  let best = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    const p = parts(r?.tag_name);
    if (!p || !r.prerelease || r.draft) continue;
    if ((!best || newer(p, best.p)) && (!mine || newer(p, mine))) best = { p, tag: r.tag_name, url: String(r.html_url || '').startsWith('https://github.com/') ? r.html_url : '' };
  }
  return best ? { tag: best.tag, label: best.tag.slice('master-v'.length), url: best.url } : null;
}
async function check({ repo = require('./edition.cjs').EDITIONS.master.home, current, fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://api.github.com/repos/' + repo + '/releases?per_page=30', { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Maxwell' } });
  if (!res.ok) throw Error('GitHub answered ' + res.status + '.');
  return pick(await res.json(), current);
}
module.exports = { pick, check, newer };
