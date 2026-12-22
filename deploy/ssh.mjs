import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../', import.meta.url))
const host = 'homelab01'
const check = process.argv[2] === '--check'
if (process.argv.length !== (check ? 3 : 2)) throw new Error('Uso: node deploy/ssh.mjs [--check]')

function read(command, ...args) {
  return execFileSync(command, args, { cwd, encoding: 'utf8' }).trim()
}

const sha = read('git', 'rev-parse', 'HEAD')
const version = `main-${sha.slice(0, 12)}`
if (!/^[a-f0-9]{40}$/.test(sha) || read('git', 'branch', '--show-current') !== 'main') {
  throw new Error('Ejecuta el despliegue desde main.')
}
if (read('git', 'status', '--porcelain')) throw new Error('Hay cambios locales sin guardar en Git.')
function checkOrigin() {
  if (read('git', 'ls-remote', '--exit-code', 'origin', 'refs/heads/main').split('\t')[0] !== sha) {
    throw new Error('El commit local no coincide con origin/main.')
  }
}
checkOrigin()
console.log(`${host} · ${version}`)
const archive = execFileSync('git', ['archive', '--format=tar.gz', sha], { cwd, maxBuffer: 128 * 1024 * 1024 })
const dir = read('ssh', host, 'mktemp -d /tmp/jona-deploy.XXXXXXXXXX')
if (!/^\/tmp\/jona-deploy\.[a-zA-Z0-9]{10}$/.test(dir)) throw new Error('Directorio temporal inesperado.')

function remote(command) {
  execFileSync('ssh', [host, `cd ${dir} && ${command}`], { stdio: 'inherit' })
}

try {
  execFileSync('ssh', [host, `tar -xzf - -C ${dir}`], { input: archive, stdio: ['pipe', 'inherit', 'inherit'] })
  remote('bash -n deploy/update.sh && bash -n deploy/package.sh && bash tests/release-update.test.sh')
  remote('systemctl --user is-enabled jona-homelab.service && systemctl --user is-active jona-homelab.service')
  if (!check) {
    remote(`bash deploy/package.sh ${version}`)
    checkOrigin()
    remote(`bash deploy/update.sh --version ${version} --package-dir ${dir}/artifacts`)
  }
  const active = read('ssh', host, 'cat ~/.local/share/jona-homelab/current/RELEASE_VERSION')
  console.log(`Versión activa: ${active}`)
  if (!check && active !== version) throw new Error('El servidor no ha activado el commit solicitado.')
  remote('systemctl --user is-active jona-homelab.service')
  const health = read('ssh', host, 'curl -fsS --max-time 10 http://127.0.0.1:3000/api/health')
  if (JSON.parse(health).status !== 'ok') throw new Error('Estado del panel incorrecto.')
  console.log(health)
}
finally {
  execFileSync('ssh', [host, `rm -rf --one-file-system -- ${dir}`], { stdio: 'inherit' })
}
