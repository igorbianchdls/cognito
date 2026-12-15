// Monta as telas reais do ERP (menu, listas e formulários) para abrir num navegador sem o Next e sem o login:
// o Clerk vira uma pessoa de teste já logada (dona da Empresa fictícia A) e a navegação do Next vira o histórico do
// navegador. Os dados vêm do servidor real do ERP em modo de teste (tests/erp/api-http-smoke.mjs --serve-ui).
// Saída: .cache/erp-ui/{index.html,bundle.js,styles.css}.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { compile } from '@tailwindcss/node'

const root = resolve('.'), output = resolve('.cache/erp-ui')
mkdirSync(output, { recursive: true })

const fixtures = {
  'next/navigation': `import {useSyncExternalStore,useMemo} from 'react'
    const subscribe=fn=>{window.addEventListener('popstate',fn);return()=>window.removeEventListener('popstate',fn)}
    const snapshot=()=>window.location.href
    function useLocation(){return useSyncExternalStore(subscribe,snapshot,snapshot)}
    export function navigate(href,replace=false){history[replace?'replaceState':'pushState']({},'',href);window.dispatchEvent(new PopStateEvent('popstate'))}
    export function useSearchParams(){return new URL(useLocation()).searchParams}
    export function usePathname(){return new URL(useLocation()).pathname}
    export function useParams(){return {}}
    export function useRouter(){return useMemo(()=>({replace:h=>navigate(h,true),push:h=>navigate(h),back:()=>history.back(),refresh:()=>{},prefetch:()=>{}}),[])}
    export function redirect(h){navigate(h,true)} export function notFound(){throw new Error('notFound')}`,
  'next/link': `import {navigate} from 'next/navigation'
    export default function Link({href,children,prefetch,replace,scroll,...props}){const url=typeof href==='string'?href:String(href.pathname||'');return <a {...props} href={url} onClick={e=>{props.onClick?.(e);if(!e.defaultPrevented&&e.button===0&&!e.metaKey&&!e.ctrlKey){e.preventDefault();navigate(url)}}}>{children}</a>}`,
  'next/image': `export default function Image({src,alt,fill,priority,...props}){return <img src={typeof src==='string'?src:src?.src} alt={alt} {...props}/>}`,
  '@clerk/nextjs': `const user={id:'local_owner',fullName:'Pessoa de teste',firstName:'Pessoa',primaryEmailAddress:{emailAddress:'owner@example.invalid'},imageUrl:''}
    const auth={isLoaded:true,isSignedIn:true,userId:'local_owner',orgId:'org_teste',sessionId:'sess_teste',getToken:async()=>'teste',signOut:async()=>{}}
    export const useAuth=()=>auth
    export const useUser=()=>({isLoaded:true,isSignedIn:true,user})
    export const useClerk=()=>({signOut:async()=>{},openUserProfile(){},setActive:async()=>{}})
    export const useOrganization=()=>({isLoaded:true,organization:{id:'org_teste',name:'Empresa fictícia A'},membership:{role:'org:admin'}})
    export const useOrganizationList=()=>({isLoaded:true,userMemberships:{data:[]},setActive:async()=>{}})
    export const useSignIn=()=>({isLoaded:true}); export const useSignUp=()=>({isLoaded:true})
    const Nada=()=>null; export {Nada as UserButton,Nada as UserProfile,Nada as SignInButton,Nada as SignUpButton}
    export const Show=({children})=>children`,
  // Empresa ativa: categoria "gestão" (o menu do ERP), sem buscar a lista de empresas.
  useEmpresaAtiva: `const ativa={id:1,nome:'Empresa fictícia A',organizacao:'org_teste',categoria:'gestao'}
    export function useEmpresaAtiva(){return {empresas:[ativa],ativa,categoria:'gestao',carregado:true,erro:''}}
    export async function recarregarEmpresas(){} export async function mudarCategoria(){}`,
  Seletor: `export const roleLabel={'org:admin':'Administrador','org:member':'Membro'}
    export function CompanySwitcher(){return <div className='px-2 text-[13px]'>Empresa fictícia A</div>}`,
  AuthUserMenu: `export function AuthUserMenu(){return <div className='text-[13px]'>Pessoa de teste</div>}`,
  NotasProvider: `export const useNotasOpcional=()=>null; export const useNotas=()=>{throw new Error('sem notas')}; export const EVENTO_RENOMEAR='notas:renomear'
    export function NotasProvider({children}){return children}`,
  ArvoreNotas: `export function ArvoreNotas(){return null}`,
}
const byPath = [[/\/useEmpresaAtiva$/, 'useEmpresaAtiva'], [/\/empresa\/Seletor$/, 'Seletor'], [/\/AuthUserMenu$/, 'AuthUserMenu'], [/\/NotasProvider$/, 'NotasProvider'], [/\/ArvoreNotas$/, 'ArvoreNotas']]

// A mesma escolha de página das rotas /erp, /erp/[section] e /erp/[section]/[module].
const entry = `import React from 'react'
import {createRoot} from 'react-dom/client'
import {usePathname} from 'next/navigation'
import ErpPage from '@/products/erp/frontend/pages/ErpPage'
import SettingsPage from '@/products/auth/frontend/pages/SettingsPage'
import { ChavesView } from '@/products/analytics/frontend/ChavesView'
import { AppShell } from '@/products/plataforma/frontend/shell/AppShell'
import '@/products/erp/frontend/styles/workspace.css'
import '@/products/erp/frontend/styles/dashboards.css'
// /configuracoes com um estado fixo (as gravações vão à API de teste, que não tem essas rotas).
const settings={currentUserRole:'owner',sellers:[{id:1,name:'Vendedora Ana'}],
  profile:{clerkUserId:'local_owner',email:'owner@example.invalid',fullName:'Pessoa de teste',sharedUserId:1},
  workspace:{id:1,name:'Empresa fictícia A',slug:'empresa-ficticia-a',status:'active'},
  members:[{userId:1,email:'owner@example.invalid',fullName:'Pessoa de teste',role:'owner',status:'active',profileId:'administrador'},
    {userId:2,email:'vendas@example.invalid',fullName:'Ana Vendas',role:'member',status:'active',profileId:'vendas',sellerId:1,salesScope:'proprias',maxDiscountPercent:10,portalAccess:false}]}
function App(){
  const parts=usePathname().split('/').filter(Boolean)
  if(parts[0]==='configuracoes'&&parts[1]==='api') return <AppShell insetClassName='bg-[#fafafa]'><ChavesView/></AppShell>
  if(parts[0]==='configuracoes') return <SettingsPage initialState={settings} initialSection={new URLSearchParams(location.search).get('secao')||undefined}/>
  if(parts.length<=1) return <ErpPage key='/erp'/>
  if(parts.length===2) return parts[1]==='relatorios'?<ErpPage key='rel' section='relatorios' reportsIndex/>:<ErpPage key={parts[1]} section={parts[1]}/>
  return <ErpPage key={parts.join('/')} section={parts[1]} module={parts[2]}/>
}
createRoot(document.getElementById('root')).render(<App/>)`

const result = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'tsx' }, outfile: resolve(output, 'bundle.js'), bundle: true, platform: 'browser', format: 'iife',
  jsx: 'automatic', alias: { '@': resolve(root, 'src') }, logLevel: 'error', metafile: true,
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'dataurl' },
  plugins: [{ name: 'otto-fixtures', setup(b) {
    b.onResolve({ filter: /^(next\/(navigation|link|image)|@clerk\/nextjs)$/ }, args => ({ path: args.path, namespace: 'fixture' }))
    b.onResolve({ filter: /(useEmpresaAtiva|Seletor|AuthUserMenu|NotasProvider|ArvoreNotas)$/ }, args => {
      const hit = byPath.find(([re]) => re.test(args.path)); return hit ? { path: hit[1], namespace: 'fixture' } : undefined
    })
    b.onResolve({ filter: /^server-only$/ }, () => ({ path: 'server-only', namespace: 'fixture' }))
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'tsx', resolveDir: root, contents: fixtures[args.path] ?? '' }))
  } }],
})

// CSS: Tailwind com as classes usadas nas telas do ERP, do menu e dos componentes, mais o CSS importado pelos módulos.
function sourceFiles(path) { if (/\.tsx?$/.test(path)) return [path]; return readdirSync(path, { withFileTypes: true }).flatMap(e => e.isDirectory() ? sourceFiles(resolve(path, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [resolve(path, e.name)] : []) }
const text = ['src/products/erp/frontend', 'src/products/plataforma/frontend', 'src/products/auth/frontend', 'src/products/analytics/frontend/ChavesView.tsx', 'src/components'].flatMap(dir => sourceFiles(resolve(root, dir))).map(f => readFileSync(f, 'utf8')).join('\n')
const css = await compile(readFileSync('src/app/globals.css', 'utf8'), { base: resolve('src/app'), onDependency: () => {} })
const tailwind = css.build([...new Set([...text.split(/[\s"'`{},;]+/), ...(text.match(/[\w-]+-\[[^\]\s]+\]/g) || [])])])
const modules = existsSync(resolve(output, 'bundle.css')) ? readFileSync(resolve(output, 'bundle.css'), 'utf8') : ''
writeFileSync(resolve(output, 'styles.css'), tailwind + '\n' + modules)
writeFileSync(resolve(output, 'index.html'), '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/styles.css"><style>:root{--font-geist-sans:system-ui,sans-serif}body{margin:0}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>')
console.log(JSON.stringify({ built: true, kb: Math.round(Object.values(result.metafile.outputs).reduce((s, o) => s + o.bytes, 0) / 1024) }))
