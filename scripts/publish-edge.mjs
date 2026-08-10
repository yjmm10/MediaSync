/**
 * 通过 Microsoft Edge Add-ons Update API v1.1 上传并 Publish 扩展包。
 *
 * Usage:
 *   node scripts/publish-edge.mjs --zip mediasync-3.3.0-edge.zip --version 3.3.0
 *
 * Env（均不入库；缺 Client ID / API Key 时 skip 并 exit 0）:
 *   EDGE_CLIENT_ID
 *   EDGE_API_KEY
 *   EDGE_PRODUCT_ID  — 可选，默认 MediaSync 已上架产品
 *
 * Docs:
 *   https://learn.microsoft.com/en-us/microsoft-edge/extensions/update/api/using-addons-api
 */

import { readFileSync, existsSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(__dirname, '..')

const API_ROOT = 'https://api.addons.microsoftedge.microsoft.com'
/** MediaSync Edge 产品（Partner Center Product ID）；可用 EDGE_PRODUCT_ID 覆盖 */
const DEFAULT_PRODUCT_ID = '121e43d5-ecb2-452c-b0d9-7fe58de8f196'

const POLL_INTERVAL_MS = 10_000
const POLL_TIMEOUT_MS = 20 * 60 * 1000

function usage() {
  console.error(
    'Usage: node scripts/publish-edge.mjs --zip <path> --version <semver> [--changelog <path>]',
  )
}

function parseArgs(argv) {
  /** @type {{ zip?: string, version?: string, changelog?: string }} */
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--zip') out.zip = argv[++i]
    else if (a === '--version') out.version = argv[++i]
    else if (a === '--changelog') out.changelog = argv[++i]
    else if (a === '-h' || a === '--help') {
      usage()
      process.exit(0)
    } else {
      console.error(`Unknown arg: ${a}`)
      usage()
      process.exit(1)
    }
  }
  return out
}

/**
 * @param {string} changelogPath
 * @param {string} version
 */
function extractChangelogNotes(changelogPath, version) {
  if (!existsSync(changelogPath)) {
    return `Release v${version}`
  }
  const text = readFileSync(changelogPath, 'utf8')
  const lines = text.split(/\r?\n/)
  const header = new RegExp(`^## v${escapeRegExp(version)}(?:$|\\s|\\()`)
  let found = false
  const body = []
  for (const line of lines) {
    if (!found) {
      if (header.test(line)) {
        found = true
      }
      continue
    }
    if (/^##\s/.test(line) || line.trim() === '---') break
    body.push(line)
  }
  const notes = body
    .join('\n')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim()
  return notes || `Release v${version}`
}

/** @param {string} s */
function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * @param {string | null} location
 */
function parseOperationId(location) {
  if (!location) return null
  const trimmed = location.trim()
  const parts = trimmed.split('/').filter(Boolean)
  return parts[parts.length - 1] || null
}

/**
 * @param {string} clientId
 * @param {string} apiKey
 * @param {string} method
 * @param {string} path
 * @param {Buffer | string | undefined} body
 * @param {string | undefined} contentType
 */
async function edgeFetch(clientId, apiKey, method, path, body, contentType) {
  /** @type {Record<string, string>} */
  const headers = {
    Authorization: `ApiKey ${apiKey}`,
    'X-ClientID': clientId,
  }
  if (contentType) headers['Content-Type'] = contentType

  const res = await fetch(`${API_ROOT}${path}`, {
    method,
    headers,
    body,
  })

  const location = res.headers.get('Location') || res.headers.get('location')
  const text = await res.text()
  let json = null
  if (text) {
    try {
      json = JSON.parse(text)
    } catch {
      json = null
    }
  }

  return { res, location, text, json }
}

/**
 * @param {string} clientId
 * @param {string} apiKey
 * @param {string} statusPath
 * @param {string} label
 */
async function pollUntilDone(clientId, apiKey, statusPath, label) {
  const deadline = Date.now() + POLL_TIMEOUT_MS
  while (Date.now() < deadline) {
    const { res, json, text } = await edgeFetch(clientId, apiKey, 'GET', statusPath)
    if (!res.ok) {
      throw new Error(`${label} status HTTP ${res.status}: ${text}`)
    }
    const status = json?.status
    console.log(`[edge] ${label} status=${status ?? 'unknown'}`)
    if (status === 'Succeeded') return json
    if (status === 'Failed') {
      const detail = JSON.stringify(json, null, 2)
      throw new Error(`${label} failed:\n${detail}`)
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
  }
  throw new Error(`${label} timed out after ${POLL_TIMEOUT_MS / 1000}s`)
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const clientId = process.env.EDGE_CLIENT_ID?.trim()
  const apiKey = process.env.EDGE_API_KEY?.trim()
  const productId =
    process.env.EDGE_PRODUCT_ID?.trim() || DEFAULT_PRODUCT_ID

  if (!clientId || !apiKey) {
    console.warn(
      '::warning::EDGE_CLIENT_ID / EDGE_API_KEY not set — skip Edge Add-ons upload',
    )
    process.exit(0)
  }

  if (!args.zip || !args.version) {
    usage()
    process.exit(1)
  }

  const zipPath = resolve(args.zip)
  if (!existsSync(zipPath)) {
    console.error(`Missing zip: ${zipPath}`)
    process.exit(1)
  }

  const changelogPath = resolve(args.changelog || join(repoRoot, 'CHANGELOG.md'))
  const notes = extractChangelogNotes(changelogPath, args.version)
  console.log(`[edge] product=${productId}`)
  console.log(`[edge] zip=${zipPath}`)
  console.log(`[edge] notes preview (${notes.length} chars):\n${notes.slice(0, 400)}${notes.length > 400 ? '…' : ''}`)

  const zipBuf = readFileSync(zipPath)

  console.log('[edge] uploading package…')
  const upload = await edgeFetch(
    clientId,
    apiKey,
    'POST',
    `/v1/products/${productId}/submissions/draft/package`,
    zipBuf,
    'application/zip',
  )
  if (upload.res.status !== 202) {
    console.error(`Upload HTTP ${upload.res.status}: ${upload.text}`)
    process.exit(1)
  }
  const uploadOp = parseOperationId(upload.location)
  if (!uploadOp) {
    console.error('Upload succeeded but Location/operationId missing')
    process.exit(1)
  }
  console.log(`[edge] upload operationId=${uploadOp}`)
  await pollUntilDone(
    clientId,
    apiKey,
    `/v1/products/${productId}/submissions/draft/package/operations/${uploadOp}`,
    'upload',
  )

  console.log('[edge] publishing submission…')
  const publish = await edgeFetch(
    clientId,
    apiKey,
    'POST',
    `/v1/products/${productId}/submissions`,
    JSON.stringify({ notes }),
    'application/json',
  )
  if (publish.res.status !== 202) {
    console.error(`Publish HTTP ${publish.res.status}: ${publish.text}`)
    process.exit(1)
  }
  const publishOp = parseOperationId(publish.location)
  if (!publishOp) {
    console.error('Publish accepted but Location/operationId missing')
    process.exit(1)
  }
  console.log(`[edge] publish operationId=${publishOp}`)
  await pollUntilDone(
    clientId,
    apiKey,
    `/v1/products/${productId}/submissions/operations/${publishOp}`,
    'publish',
  )

  console.log('[edge] submission published (store review may still be pending)')
}

main().catch((err) => {
  console.error(err?.stack || err)
  process.exit(1)
})
