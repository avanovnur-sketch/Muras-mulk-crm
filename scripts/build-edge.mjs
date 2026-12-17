// Сборка Edge Function «crm» в один файл для Supabase (Deno)
import { build } from 'esbuild'
import { mkdirSync, writeFileSync } from 'node:fs'

mkdirSync('supabase/functions/crm/dist', { recursive: true })
writeFileSync('supabase/functions/crm/dist/empty.js', 'export {}\n')
await build({
  entryPoints: ['supabase/functions/crm/index.ts'],
  outfile: 'supabase/functions/crm/dist/index.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  external: ['node:*', 'npm:*'],
  // зависимости Deno подтянет сам из npm — в файл попадает только наш код
  plugins: [{
    name: 'npm-specifiers',
    setup(b) {
      const map = { '@supabase/supabase-js': 'npm:@supabase/supabase-js@2', 'libphonenumber-js/max': 'npm:libphonenumber-js@1/max' }
      b.onResolve({ filter: /^(@supabase\/supabase-js|libphonenumber-js\/max)$/ }, (a) => ({ path: map[a.path], external: true }))
    },
  }],
  alias: { 'server-only': './supabase/functions/crm/dist/empty.js' },
  banner: { js: 'import { Buffer } from "node:buffer";\nglobalThis.Buffer ??= Buffer;' },
  legalComments: 'none',
  minifyWhitespace: true, minifySyntax: true,
  logLevel: 'info',
})
