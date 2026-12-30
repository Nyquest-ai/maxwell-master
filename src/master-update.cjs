'use strict';
// Maxwell Master's own updates (M1, docs/MASTER.md): the newest master-v<x.y.z>-rc.<n>
// pre-release on GitHub, compared with the preview this build is (maxwellLabel in its
// package.json), from Master's own repository (EDITIONS.master.home). On Windows the
// installed copy downloads, checks and installs it itself (master-selfupdate.cjs);
// elsewhere Master tells you and links the release.
const LABEL = /^master-v(\d+)\.(\d+)\.(\d+)-rc\.(\d{1,3})$/;
const parts = tag => { const m = LABEL.exec(String(tag || '')); return m ? m.slice(1).map(Number) : null; };
function newer(a, b) {
  for (let i = 0; i < 4; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}
// The Windows package of a release and its checksum file, only from this release's own
// download address on github.com. The name is tools/release-names.cjs masterName's, which
// the app doesn't package.
const windowsZip = label => 'Maxwell-Master-' + label + '-win-x64.zip';
function windowsAssets(release, tag) {
  const name = windowsZip(tag.slice('master-v'.length));
  const base = 'https://github.com/' + require('./edition.cjs').EDITIONS.master.home + '/releases/download/' + tag + '/';
  const find = n => (Array.isArray(release.assets) ? release.assets : []).find(a => a?.name === n && a.browser_download_url === base + n);
  const zip = find(name), sum = find(name + '.sha256');
  return zip && sum ? { zip: { name, url: zip.browser_download_url, size: Number(zip.size) || 0 }, sum: { url: sum.browser_download_url } } : null;
}
// releases: GitHub's list (newest first). current: '1.2.0-rc.1' or a plain version.
function pick(releases, current) {
  const mine = parts('master-v' + (/-rc\.\d+$/.test(String(current)) ? current : current + '-rc.0'));
  let best = null;
  for (const r of Array.isArray(releases) ? releases : []) {
    const p = parts(r?.tag_name);
    if (!p || !r.prerelease || r.draft) continue;
    if ((!best || newer(p, best.p)) && (!mine || newer(p, mine))) best = { p, r, tag: r.tag_name, url: String(r.html_url || '').startsWith('https://github.com/') ? r.html_url : '' };
  }
  if (!best) return null;
  const windows = windowsAssets(best.r, best.tag);
  return { tag: best.tag, label: best.tag.slice('master-v'.length), url: best.url, ...(windows && { windows }) };
}
async function check({ repo = require('./edition.cjs').EDITIONS.master.home, current, fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://api.github.com/repos/' + repo + '/releases?per_page=30', { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Maxwell' }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw Error('GitHub answered ' + res.status + '.');
  return pick(await res.json(), current);
}
module.exports = { pick, check, newer, windowsZip };
