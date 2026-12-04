const headers = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'lian-ke-github-actions',
}
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
const response = await fetch('https://api.github.com/repos/FangHaoming/lian-ke/releases?per_page=100', {
  headers,
})
if (!response.ok) {
  console.warn(`GitHub Releases request failed: HTTP ${response.status}; continuing without release metadata`)
  process.exit(0)
}

const releases = (await response.json())
  .filter((release) => !release.draft)
  .map((release) => ({
    tag: release.tag_name,
    targetCommitish: release.target_commitish,
    version: String(release.tag_name || '').replace(/^v/i, ''),
    prerelease: Boolean(release.prerelease),
    apk: release.assets?.find((asset) => /lianke-android-.*\.apk$/i.test(asset.name)),
    releaseUrl: release.html_url,
  }))
  .filter((release) => release.apk)

const versionParts = (value) => String(value).split(/[-.]/).map((part) => (/^\d+$/.test(part) ? Number(part) : part))
const compare = (left, right) => {
  const a = versionParts(left.version)
  const b = versionParts(right.version)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if (a[index] === undefined) return -1
    if (b[index] === undefined) return 1
    if (a[index] === b[index]) continue
    return a[index] > b[index] ? 1 : -1
  }
  return 0
}
const latest = (prerelease) => releases.filter((release) => release.prerelease === prerelease).sort(compare).at(-1)
const commitFor = async (release) => {
  if (!release) return ''
  try {
    const commitResponse = await fetch(
      `https://api.github.com/repos/FangHaoming/lian-ke/commits/${encodeURIComponent(release.tag)}`,
      { headers },
    )
    const commit = commitResponse.ok ? await commitResponse.json() : null
    return commit?.sha || release.targetCommitish || ''
  } catch {
    return release.targetCommitish || ''
  }
}
const emit = (prefix, release) => {
  if (!release) return
  console.log(`VITE_RELEASE_${prefix}_VERSION=${release.version}`)
  console.log(`VITE_RELEASE_${prefix}_APK_URL=${release.apk.browser_download_url}`)
  console.log(`VITE_RELEASE_${prefix}_URL=${release.releaseUrl}`)
  if (release.commit) console.log(`VITE_RELEASE_${prefix}_COMMIT=${release.commit}`)
}

const stable = latest(false)
const testing = latest(true)
stable && (stable.commit = await commitFor(stable))
testing && (testing.commit = await commitFor(testing))
emit('STABLE', stable)
emit('TESTING', testing)
