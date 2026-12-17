// Готовит исходники Edge Function для загрузки по файлам (Deno: расширения .ts, npm:-импорты)
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const OUT = 'supabase/functions/crm/src'
rmSync(OUT, { recursive: true, force: true })
const NPM = { '@supabase/supabase-js': 'npm:@supabase/supabase-js@2', 'libphonenumber-js/max': 'npm:libphonenumber-js@1/max' }
const files = []
function add(file) {
  const abs = resolve(file)
  if (files.includes(abs)) return
  files.push(abs)
  let code = readFileSync(abs, 'utf8')
  code = code.replace(/^import 'server-only'\n/m, '')
  code = code.replace(/(from\s+|import\(\s*)(['"])([^'"]+)\2/g, (m, pre, q, spec) => {
    if (NPM[spec]) return `${pre}${q}${NPM[spec]}${q}`
    if (!spec.startsWith('.')) return m
    let target = resolve(dirname(abs), spec)
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, 'index')
    target += '.ts'
    add(target)
    let rel = relative(dirname(abs), target)
    if (!rel.startsWith('.')) rel = './' + rel
    return `${pre}${q}${rel}${q}`
  })
  const out = join(OUT, relative(resolve('.'), abs).replace(/^supabase\/functions\/crm\//, ''))
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, code.replace(/'\.\.\/\.\.\/\.\.\/lib\//g, "'./lib/").replace(/"\.\.\/\.\.\/\.\.\/lib\//g, '"./lib/'))
}
add('supabase/functions/crm/index.ts')
// Buffer для кода коннекторов
const idx = join(OUT, 'index.ts')
const shim = [
  'import { Buffer } from "node:buffer";',
  '(globalThis as any).Buffer ??= Buffer;',
  '// process.env в Supabase только для чтения — подменяем process своим объектом',
  'try { Object.defineProperty(globalThis, "process", { value: { env: {} }, writable: true, configurable: true }) }',
  'catch { (globalThis as any).process = { env: {} } }',
  '',
].join('\n')
writeFileSync(idx, shim + readFileSync(idx, 'utf8'))
console.log(files.map((f) => relative(resolve('.'), f)).join('\n'))
