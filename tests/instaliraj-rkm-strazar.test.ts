// TASK-6308: timer stražara globalne pauze — idempotentna instalacija (drugi prolaz = 0 radnji).
// Lažni systemctl (zapisuje pozive i pamti enable), lažni HOME — pravi systemd se ne dira.
import { describe, test, expect } from 'bun:test'
import { mkdtempSync, writeFileSync, mkdirSync, chmodSync, readFileSync, existsSync } from 'fs'
import { join } from 'path'

const PAKET = join(import.meta.dir, '..')
const SKRIPTA = join(PAKET, 'scripts', 'instaliraj-rkm-strazar.sh')
const TMP = join(process.env.HOME || '/tmp', '.tmp')   // /tmp je noexec u kontejneru

function okolina() {
  mkdirSync(TMP, { recursive: true })
  const home = mkdtempSync(join(TMP, 'rkm-strazar-'))
  const bin = join(home, 'bin'); mkdirSync(bin)
  const trag = join(home, 'systemctl.log'); const stanje = join(home, 'ukljucen')
  writeFileSync(join(bin, 'systemctl'), `#!/bin/bash
echo "$*" >> "${trag}"
case "$2" in
  enable) touch "${stanje}" ;;
  is-enabled|is-active) [ -f "${stanje}" ] ;;
  *) exit 0 ;;
esac
`); chmodSync(join(bin, 'systemctl'), 0o755)
  const alat = join(home, '.claude', 'regoc', 'tools', 'servisi')
  mkdirSync(alat, { recursive: true }); writeFileSync(join(alat, 'restart_kad_mirno.sh'), '#!/bin/bash\n')
  return { home, trag, env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, XDG_RUNTIME_DIR: home } as any }
}
const pokreni = (o: ReturnType<typeof okolina>, args: string[] = []) => {
  const r = Bun.spawnSync(['bash', SKRIPTA, ...args], { env: o.env, stdout: 'pipe', stderr: 'pipe' })
  return { kod: r.exitCode, izlaz: r.stdout.toString() + r.stderr.toString() }
}

describe('scripts/instaliraj-rkm-strazar.sh (TASK-6308)', () => {
  test('prvi prolaz: zapiše service+timer (ExecStart = alat --strazar) i uključi timer', () => {
    const o = okolina()
    const r = pokreni(o)
    expect(r.kod).toBe(0)
    const svc = readFileSync(join(o.home, '.config/systemd/user/regoc-rkm-strazar.service'), 'utf-8')
    expect(svc).toContain(`ExecStart=/bin/bash ${o.home}/.claude/regoc/tools/servisi/restart_kad_mirno.sh --strazar`)
    expect(readFileSync(join(o.home, '.config/systemd/user/regoc-rkm-strazar.timer'), 'utf-8')).toContain('OnUnitActiveSec=5min')
    expect(readFileSync(o.trag, 'utf-8')).toContain('--user enable --now regoc-rkm-strazar.timer')
    expect(r.izlaz).toContain('radnji: 3')
  })

  test('drugi prolaz: 0 radnji (idempotentno)', () => {
    const o = okolina()
    pokreni(o)
    const r = pokreni(o)
    expect(r.kod).toBe(0)
    expect(r.izlaz).toContain('radnji: 0')
  })

  test('--suho ništa ne zapiše', () => {
    const o = okolina()
    const r = pokreni(o, ['--suho'])
    expect(r.kod).toBe(0)
    expect(existsSync(join(o.home, '.config/systemd/user/regoc-rkm-strazar.service'))).toBe(false)
    expect(r.izlaz).toContain('radnji: 3')
  })

  test('nema alata (komplet nije instaliran) → izlaz 2', () => {
    const o = okolina()
    const r = pokreni({ ...o, env: { ...o.env, TM_KOMPLET_DIR: join(o.home, 'nema') } })
    expect(r.kod).toBe(2)
  })
})
