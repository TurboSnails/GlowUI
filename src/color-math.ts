// 浏览器试色和命令行使用同一套 sRGB 算法。serve.ts 也把这个无外部依赖的函数送进页面。
export function colorMath() {
  const rgb = (hex:string) => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))
  const light = (channels:number[]) => {
    const [r,g,b] = channels.map(v => { const c=v/255; return c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4 })
    return 0.2126*r + 0.7152*g + 0.0722*b
  }
  const ratio = (a:number,b:number) => (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)
  const measure = (text:string,background:string) => ratio(light(rgb(text)),light(rgb(background)))
  const label = (value:number) => Math.floor(value*100)/100 + ':1'
  return {rgb,light,ratio,measure,label}
}
