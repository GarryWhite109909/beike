import { readFile } from 'node:fs/promises';
import type { NextRequest } from 'next/server';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { ownerJson } from '@/lib/server/agent-runtime/route-response';
import { sampleReports,schoolData,schoolReports } from '@/lib/server/school-reports';

export async function GET(req:NextRequest){
  return withRequestOwner(req,async(principal,headers)=>{
    headers.set('Cache-Control','private, no-store');
    const path=process.env.ZHIXU_SCHOOL_DATA_FILE;
    const params=req.nextUrl.searchParams;
    const filters={
      grade:params.get('grade') || undefined,
      subject:params.get('subject') || undefined,
      room:params.get('room') || undefined,
    };
    if(!path) return ownerJson({demo:true,reports:sampleReports(filters)},200,headers);
    if(principal.kind!=='user'||principal.assurance!=='verified') return ownerJson({error:'请使用学校账号登录'},403,headers);
    try {
      const data=schoolData.parse(JSON.parse(await readFile(path,'utf8')));
      const reports=schoolReports(principal,data,filters);
      if(!reports.length) return ownerJson({error:'当前账号没有报表权限'},403,headers);
      return ownerJson({demo:false,reports},200,headers);
    } catch {
      return ownerJson({error:'成绩数据读取失败，请管理员检查数据格式和重复记录'},503,headers);
    }
  });
}
