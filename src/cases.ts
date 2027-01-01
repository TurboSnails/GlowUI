import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { freeze, importSaved, savedFolder } from './freeze.ts'
import { firstLook } from './pipeline.ts'
import { ROOT, saveCase, type Case, type Source } from './store.ts'

const oneOf = <T extends string>(x: string | undefined, list: readonly T[], name: string): T => { if (!list.includes(x as T)) throw new Error(`${name} 需为 ${list.join('、')}`); return x as T }

export function designInput(value: unknown) {
  if (typeof value !== 'string' || value.length > 50000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
    throw new Error('请使用不超过 50000 个字的纯文本设计规范')
  return value.trim() ? value : ''
}

export function readDesignInput(path: string) {
  if (!/\.(md|markdown)$/i.test(path) || !existsSync(path)) throw new Error('请用 --design-md 指定已有的 Markdown 文件')
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > 200000) throw new Error('请选择不超过 50000 个字的设计规范文件')
  const raw = readFileSync(path)
  let content: string
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(raw) }
  catch { throw new Error('设计规范需要用 UTF-8 编码') }
  if (!content.trim()) throw new Error('设计规范文件为空')
  return designInput(content)
}

type Options = {
  html?: string; image?: string; brief?: string; design?: string; url?: string; title?: string; size?: string; scale?: string
  private?: boolean; freeze?: boolean; fetch?: boolean; dark?: boolean; 'wait-for'?: string
  platform?: string; origin?: string; lock?: string[]; hide?: string[]; reference?: string
}

export async function create(id: string, v: Options, log: (text: string) => void = console.log) {
  const given = (['html', 'url', 'image', 'brief'] as const).filter((k) => v[k])
  if (given.length !== 1) throw new Error('--html、--url、--image、--brief 需要且只能给一个')
  const kind = given[0]!, dir = join(ROOT, v.private ? 'private' : 'cases', id)
  if (existsSync(join(ROOT, 'cases', id)) || existsSync(join(ROOT, 'private', id))) throw new Error(`案例 ${id} 已存在，换个名字以免混淆旧结果`)
  if (!(Number(v.scale) > 0 && Number(v.scale) <= 4)) throw new Error('--scale 需在 0 到 4 之间')
  const size = (v.size ?? '375x812').match(/^(\d+)x(\d+)$/)
  if (!size) throw new Error('--size 格式为 375x812')
  if (v.freeze && kind !== 'url') throw new Error('--freeze 只用于 --url')
  if (v.fetch && kind !== 'html') throw new Error('--fetch 只用于 --html 导入浏览器保存的网页')
  const platform = oneOf(v.platform, ['web', 'android', 'ios'], '--platform')
  let source: Source
  if (kind === 'url') {
    const u = new URL(v.url!)
    if (!/^https?:$/.test(u.protocol)) throw new Error('--url 只支持 http 和 https')
    if (v.freeze) {
      mkdirSync(dir, { recursive: true })
      const notes = await freeze(u.href, dir, { size: { width: +size[1]!, height: +size[2]! }, scale: Number(v.scale), waitFor: v['wait-for'], colorScheme: v.dark ? 'dark' : 'light' })
        .catch((e) => { rmSync(dir, { recursive: true, force: true }); throw e })
      log(notes.length ? `已冻结，但有几处需要留意，请先看一眼 source.html：\n${notes.slice(0, 6).map((n) => `  ? ${n}`).join('\n')}` : '已冻结，与原页面一致')
      if (!v.private) log('快照会随 cases/ 进入 Git。页面含账号或他人信息时，请删掉这个案例并加 --private 重建')
      source = { kind: 'html', path: 'source.html' }
    } else source = { kind, url: u.href, ...(v['wait-for'] ? { waitFor: v['wait-for'] } : {}) }
  } else {
    const file = resolve(v[kind]!)
    if (!existsSync(file)) throw new Error(`找不到 ${file}`)
    if (kind === 'image' && !/\.(png|jpe?g)$/i.test(file)) throw new Error('--image 只支持 PNG 和 JPG')
    const name = kind === 'image' ? 'reference' + extname(file).toLowerCase() : kind === 'html' ? 'source.html' : 'brief.md'
    const saved = kind === 'html' && (/\.mht(ml)?$/i.test(file) || savedFolder(file) !== null)
    if (v.fetch && !saved) throw new Error('请上传 MHTML 或连同素材文件夹一起上传保存的网页，再勾选补取图片和字体')
    mkdirSync(dir, { recursive: true })
    if (saved) {
      const notes = await importSaved(file, dir, v.fetch!).catch((e) => { rmSync(dir, { recursive: true, force: true }); throw e })
      log(['已导入保存的网页，脚本、隐藏字段和页面令牌已去掉', ...notes.map((n) => `  ? ${n}`)].join('\n'))
    } else copyFileSync(file, join(dir, name))
    source = kind === 'image' ? { kind, path: name, origin: oneOf(v.origin, ['device', 'reconstructed', 'fixture'], '--origin'), regions: [] } : { kind, path: name }
    if (kind === 'html' && !saved) log(`只复制了 ${basename(file)}。它引用的本地图片和样式请放进 ${dir}`)
  }
  const c: Case = { id, title: v.title ?? id, source, viewport: { width: +size[1]!, height: +size[2]!, scale: Number(v.scale) }, ...(v.dark ? { colorScheme: 'dark' as const } : {}), locked: v.lock!, ...(v.hide ? { hide: v.hide } : {}), platform }
  if (source.kind === 'brief') c.raster = 'cpu'
  if (source.kind === 'brief' && v.design) writeFileSync(join(dir, 'DESIGN.md'), v.design, { flag: 'wx' })
  if (source.kind === 'brief' && v.reference) {
    source.reference = 'reference' + extname(v.reference).toLowerCase()
    copyFileSync(v.reference, join(dir, source.reference))
  }
  saveCase(c, dir)
  log(`已创建 ${dir}`)
  if (kind === 'brief' && v.design) log('已导入 DESIGN.md，生成和微调时全文会发给所选 AI。' + (v.private ? '' : '规范随案例保存在 cases/，请勿提交私有资料。'))
  if (kind === 'html' && !v.private) log('案例会随 cases/ 进入 Git，含账号信息时请改用 --private')
  // 开发服务器可能还没启动，打不开不影响建案例。
  if (kind === 'html' || kind === 'url') for (const hint of await firstLook(id).catch((e) => [`现在打不开这个页面：${e.message.split('\n')[0]}`])) log(`  ? ${hint}`)
  if (kind === 'image') log('照片、标志、图标等请在 case.json 的 source.regions 里标出 {id,x,y,w,h}，会直接裁用原图。')
}

