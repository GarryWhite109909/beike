import { z } from 'zod';
import type { OwnerPrincipal } from '@/lib/server/identity/types';

const label = z.string().trim().min(1);
const assignment = z.discriminatedUnion('role', [
  z.object({role:z.literal('principal'),school:label,ownerId:label}),
  z.object({role:z.literal('director'),school:label,ownerId:label,grade:label}),
  z.object({role:z.literal('teacher'),school:label,ownerId:label,grade:label,room:label}),
]);
const result = z.object({school:label,grade:label,room:label,student:label,exam:label,subject:label,
  score:z.number().min(0).nullable(),maximum:z.number().positive()}).refine(r=>r.score===null || r.score<=r.maximum);
export const schoolData = z.object({assignments:z.array(assignment),results:z.array(result)}).superRefine(({results},ctx)=>{
  const seen = new Set<string>();
  for(const {school,grade,room,student,exam,subject} of results){
    const key = JSON.stringify([school,grade,room,student,exam,subject]);
    if(seen.has(key)) ctx.addIssue({code:'custom',message:'重复的学生考试记录'});
    seen.add(key);
  }
});
type Result = z.infer<typeof result>;
type Assignment = z.infer<typeof assignment>;
export type SchoolReportFilters = { grade?: string; subject?: string; room?: string };

function statistics(records:Result[]){
  const scores = records.flatMap(r=>r.score===null?[]:[100*r.score/r.maximum]);
  return {present:scores.length,absent:records.length-scores.length,
    average:scores.length? scores.reduce((sum,n)=>sum+n,0)/scores.length:null,
    below:scores.filter(n=>n<60).length};
}

function rowsForAssignment(scope:Assignment, results:Result[]){
  return results.filter(row => row.school===scope.school &&
    (scope.role==='principal' || scope.grade===row.grade) &&
    (scope.role!=='teacher' || scope.room===row.room));
}

function forAssignment(scope:Assignment, results:Result[], filters:SchoolReportFilters = {}){
  const availableRows=rowsForAssignment(scope, results);
  const scopedRows=availableRows.filter(row =>
    (!filters.grade || filters.grade===row.grade) &&
    (!filters.subject || filters.subject===row.subject) &&
    (!filters.room || filters.room===row.room));
  const exams = new Map<string,Result[]>();
  for(const row of scopedRows){
    const key=JSON.stringify([row.exam,row.subject]);
    const rows=exams.get(key) ?? [];
    rows.push(row);
    exams.set(key,rows);
  }
  const area=[scope.school, ('grade' in scope ? scope.grade : filters.grade), ('room' in scope ? scope.room : filters.room)].filter(Boolean).join(' · ');
  return {area,role:scope.role, filters:{
    grades:Array.from(new Set(availableRows.map(row=>row.grade))).sort(),
    subjects:Array.from(new Set(availableRows.map(row=>row.subject))).sort(),
    rooms:Array.from(new Set(availableRows.map(row=>row.room))).sort(),
  }, exams:Array.from(exams.values(),rows=>{
    const groups=new Map<string,Result[]>();
    for(const row of rows){
      const key=scope.role==='principal'?row.grade:scope.role==='director'?row.room:row.student;
      const group=groups.get(key) ?? [];
      group.push(row);
      groups.set(key,group);
    }
    return {exam:rows[0].exam,subject:rows[0].subject,...statistics(rows),
      groups:Array.from(groups,([name,group])=>({name,...statistics(group),
        ...(scope.role==='teacher'?{mark:group[0].score===null?'缺考':`${group[0].score} / ${group[0].maximum}`}:{})}))};
  })};
}

export function schoolReports(principal:OwnerPrincipal,data:z.infer<typeof schoolData>,filters:SchoolReportFilters = {}){
  if(principal.kind!=='user'||principal.assurance!=='verified') return [];
  return data.assignments.filter(a=>a.ownerId===principal.ownerId).map(a=>forAssignment(a,data.results,filters));
}
export type SchoolReport = ReturnType<typeof forAssignment>;

export function sampleReports(filters:SchoolReportFilters = {}){
  const school='示例中学';
  const results:Result[]=[];
  for(const [index,grade] of ['八年级','九年级','高一','高二'].entries()){
    for(const room of ['1 班','2 班','3 班']){
      for(const subject of ['数学','物理']){
        for(let i=0;i<30;i++){
          const score=37+(i*17+index*13+Number(room[0])*7+(subject==='物理'?23:0))%64;
          results.push({school,grade,room,student:`学生 ${String(i+1).padStart(2,'0')}`,exam:'期中检测',subject,maximum:100,score:i===12?null:score});
        }
      }
    }
  }
  const base={ownerId:'demo',school,grade:'高一'};
  return [forAssignment({school,ownerId:'demo',role:'principal'},results,filters),forAssignment({...base,role:'director'},results,filters),forAssignment({...base,room:'1 班',role:'teacher'},results,filters)];
}
