'use client';
import {createContext,useContext,useEffect,useMemo,useState} from 'react';
type Lang='English'|'简体中文'|'日本語'|'한국어'|'Español'|'Français';
type Ctx={lang:Lang;setLang:(v:Lang)=>void;t:(en:string,zh:string)=>string};
const Context=createContext<Ctx>({lang:'English',setLang:()=>{},t:(a)=>a});
export function LanguageProvider({children}:{children:React.ReactNode}){const [lang,setLang]=useState<Lang>('English');useEffect(()=>{const v=localStorage.getItem('btj-ui-language') as Lang|null;if(v)setLang(v)},[]);const change=(v:Lang)=>{setLang(v);localStorage.setItem('btj-ui-language',v)};const t=(en:string,zh:string)=>lang==='简体中文'?zh:en;return <Context.Provider value={{lang,setLang:change,t}}>{children}</Context.Provider>}
export const useLanguage=()=>useContext(Context);
