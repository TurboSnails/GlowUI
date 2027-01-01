// 浏览器试色和命令行使用同一套 sRGB 算法。serve.ts 也把这个无外部依赖的函数送进页面。
export function colorMath() {
  const rgb = (hex:string) => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))
  const linear = (v:number) => { const c=v/255; return c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4 }
  const light = (channels:number[]) => {
    const [r,g,b] = channels.map(linear)
    return 0.2126*r + 0.7152*g + 0.0722*b
  }
  const ratio = (a:number,b:number) => (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)
  const measure = (text:string,background:string) => ratio(light(rgb(text)),light(rgb(background)))
  const label = (value:number) => Math.floor(value*100)/100 + ':1'
  return {rgb,linear,light,ratio,measure,label}
}

// 线性 sRGB 转 Oklab，系数见 https://bottosson.github.io/posts/oklab/
const {rgb,linear} = colorMath()
export function oklab(hex:string) {
  const [r,g,b] = rgb(hex).map(linear)
  const l = Math.cbrt(0.4122214708*r + 0.5363325363*g + 0.0514459929*b)
  const m = Math.cbrt(0.2119034982*r + 0.6806995451*g + 0.1073969566*b)
  const s = Math.cbrt(0.0883024619*r + 0.2817188376*g + 0.6299787005*b)
  return [
    0.2104542553*l + 0.7936177850*m - 0.0040720468*s,
    1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
    0.0259040371*l + 0.7827717662*m - 0.8086757660*s,
  ]
}
