const modules = process.env.LOCAL_NODE_MODULES || require('node:path').resolve('node_modules');
const ts = require(modules + '/typescript');
const fs = require('node:fs');
const path = require('node:path');

const stub = path.resolve('__virtual_types.d.ts');
const declarations = `
declare module '@neondatabase/serverless' {
 type Rows=Record<string,any>[];
 interface SQL { (s:TemplateStringsArray,...values:any[]):Promise<Rows>; transaction(q:Promise<Rows>[]):Promise<Rows[]>; }
 export type NeonQueryFunction<A= false,B= false> = SQL;
 export function neon(url:string):SQL;
}
declare module 'dexie' {
 type Collection<T>={equals(x:any):Collection<T>;filter(fn:(v:T)=>boolean):Collection<T>;delete():Promise<void>;reverse():Collection<T>;offset(n:number):Collection<T>;sortBy(k:keyof T):Promise<T[]>};
 export type EntityTable<T,K>={where(k:keyof T):Collection<T>;orderBy(k:keyof T):Collection<T>;put(v:T):Promise<any>;get(x:any):Promise<T|undefined>;delete(x:any):Promise<void>;update(x:any,v:Partial<T>):Promise<any>};
 export default class Dexie {constructor(n:string);version(n:number):{stores(x:any):{upgrade(fn:(tx:{table(name:string):{clear():Promise<void>}})=>unknown):void}};}
}
interface ImportMeta {env:Record<string,any>}
`;
const server = process.argv.includes('--server');
const options = {
 target:ts.ScriptTarget.ES2022,module:server?ts.ModuleKind.NodeNext:ts.ModuleKind.ESNext,moduleResolution:server?ts.ModuleResolutionKind.NodeNext:ts.ModuleResolutionKind.Bundler,
 jsx:ts.JsxEmit.ReactJSX,strict:true,skipLibCheck:true,noEmit:true,allowImportingTsExtensions:!server,baseUrl:process.cwd(),
 lib:['lib.es2022.d.ts','lib.dom.d.ts','lib.dom.iterable.d.ts'],typeRoots:[modules+'/@types'],types:['node'],
 paths:{react:[modules+'/@types/react/index.d.ts'],'react/jsx-runtime':[modules+'/@types/react/jsx-runtime.d.ts'],
 'react-dom/client':[modules+'/@types/react-dom/client.d.ts'],'lucide-react':[modules+'/lucide-react/dist/lucide-react.d.ts'],
 zod:[modules+'/zod/index.d.ts']}
};
const host=ts.createCompilerHost(options);
const original=host.getSourceFile;
host.getSourceFile=(file,version,onError,fresh)=>path.resolve(file)===stub?ts.createSourceFile(file,declarations,version,true):original(file,version,onError,fresh);
const files=(server?['api','server']:['src','api','server']).flatMap(dir=>fs.readdirSync(dir).filter(file=>/\.tsx?$/.test(file)).map(file=>path.resolve(dir,file)));
const diagnostics=ts.getPreEmitDiagnostics(ts.createProgram([...files,stub],options,host));
for(const d of diagnostics){
 const location=d.file&&d.start!==undefined?d.file.getLineAndCharacterOfPosition(d.start):null;
 console.log(d.file?.fileName,location?location.line+1:'',ts.flattenDiagnosticMessageText(d.messageText,' '));
}
console.log('Fallback type check (Neon/Dexie declarations are placeholders, not full npm check). Diagnostics:',diagnostics.length);
process.exitCode=diagnostics.length?1:0;
