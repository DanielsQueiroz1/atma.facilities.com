import {supabase} from './supabase.js';
const $=id=>document.getElementById(id), id=new URLSearchParams(location.search).get('id');
const check=r=>{if(r.error)throw r.error;return r.data;};
const labels={preventive:'Preventiva',corrective:'Corretiva',predictive:'Preditiva',inspection:'Inspeção',installation:'Instalação',operational:'Operacional',partially_operational:'Parcialmente operacional',inoperative:'Inoperante',pending:'Pendente',compliant:'Conforme',non_compliant:'Não conforme',not_applicable:'Não aplicável',before:'Antes',during:'Durante',after:'Depois',performed:'Realizado',not_performed:'Não realizado',good:'Bom',regular:'Regular',bad:'Ruim',answered:'Respondida',completed:'Concluída',verification:'Verificação',measurement:'Medição',condition:'Condição',photo:'Fotografia',text:'Texto'};
const val=v=>v==null||String(v).trim()===''?'Não informado':String(v), tr=v=>labels[v]||val(v), date=v=>v?new Date(v).toLocaleString('pt-BR',{timeZone:'America/Bahia'}):'Não informado';
let profile,doc,url,filename,busy=false;
async function all(build){const out=[];for(let i=0;;i+=500){const p=check(await build().range(i,i+499));out.push(...p);if(p.length<500)return out;}}
async function preventivePayload(){
 const result=check(await supabase.rpc('get_preventive_pdf_content',{p_work_order_id:id}));
 if(!result||typeof result.applicable!=='boolean')throw Error('Resposta inválida da consulta de PDF.');
 if(!result.applicable)return null;
 const {w,d,c,mode,fingerprint}=result;
 if(w?.id!==id||w.organization_id!==profile.organization_id||c?.work_order?.id!==id||c.hash_version!==2||c.execution_mode!=='scheduled_preventive'||!d||!c.preventive_schedule||!['ARQUIVADO','APROVADO - SEM ARQUIVO ASSINADO','RASCUNHO - NAO APROVADO'].includes(mode)||! /^[a-f0-9]{64}$/.test(fingerprint||''))throw Error('Conteúdo preventivo V2 inconsistente.');
 if(mode==='ARQUIVADO'&&(!d.archived||!d.signatures_ready||d.content_hash!==fingerprint||!d.technician||!d.client||w.status!=='completed'))throw Error('Arquivo preventivo definitivo incompleto.');
 if(mode!=='ARQUIVADO'&&(d.archived||(w.status==='completed'&&(w.signature_required||mode!=='APROVADO - SEM ARQUIVO ASSINADO'))))throw Error('Classificação do relatório inconsistente.');
 for(const key of ['preventive_tasks','preventive_revisions','rejected_reviews','photos','historical_photos'])if(!Array.isArray(c[key]))throw Error('Seção preventiva ausente: '+key);
 return {w,d,c,mode:mode.replace('NAO','NÃO'),fingerprint};
}
async function load(){
 const preventive=await preventivePayload();if(preventive)return preventive;
 const w=check(await supabase.from('work_orders').select('*').eq('id',id).eq('organization_id',profile.organization_id).single());
 const d=check(await supabase.rpc('get_work_order_signature_details',{p_work_order_id:id}));
 if(w.status==='completed'&&w.signature_required&&(!d.archived||!d.signatures_ready||!d.content||!d.technician||!d.client))throw Error('Arquivo definitivo obrigatório ausente ou incompleto. Emissão bloqueada.');
 if(d.content?.hash_version===2||d.hash_version===2)throw Error('Conteúdo V2 recebido fora do fluxo preventivo.');
 if(d.archived){if(w.status!=='completed'||!d.content||!d.signatures_ready)throw Error('Arquivo inconsistente.');return {w,d,c:d.content,mode:'ARQUIVADO'};}
 if(d.content)return {w,d,c:d.content,mode:'RASCUNHO - NÃO APROVADO'};
 if(w.signature_required)throw Error('Conteúdo assinado indisponível.');
 const [r,customer,equipment,technician,executions,photos]=await Promise.all([
 supabase.from('maintenance_reports').select('*').eq('work_order_id',id).single().then(check),
 supabase.from('customers').select('*').eq('id',w.customer_id).eq('organization_id',profile.organization_id).single().then(check),
 w.equipment_id?supabase.from('equipment').select('*').eq('id',w.equipment_id).eq('organization_id',profile.organization_id).single().then(check):null,
 w.technician_id?supabase.from('profiles').select('full_name').eq('id',w.technician_id).eq('organization_id',profile.organization_id).single().then(check):null,
 all(()=>supabase.from('checklist_executions').select('*').eq('work_order_id',id).eq('is_current',true).order('id')),
 all(()=>supabase.from('work_order_photos').select('*').eq('work_order_id',id).eq('organization_id',profile.organization_id).is('deleted_at',null).order('id'))]);
 const checklists=[];for(const e of executions){const [items,answers]=await Promise.all([all(()=>supabase.from('checklist_items').select('*').eq('template_id',e.template_id).order('position').order('id')),all(()=>supabase.from('checklist_answers').select('*').eq('execution_id',e.id).order('id'))]);const map=new Map(answers.map(a=>[a.item_id,a]));checklists.push({notes:e.notes,items:items.map(i=>({...i,...map.get(i.id)}))});}
 return {w,d:{},c:{work_order:w,report:r,customer,equipment,technician,checklists,photos},mode:w.status==='completed'&&r.status==='approved'?'LEGADO - SEM ARQUIVO ASSINADO':'RASCUNHO - NÃO APROVADO'};
}
async function photoData(path,expectedSize){const b=check(await supabase.storage.from('work-order-photos').download(path));if(expectedSize!=null&&b.size!==Number(expectedSize))throw Error('Tamanho da fotografia divergente.');const u=URL.createObjectURL(b);try{const img=new Image();img.src=u;await img.decode();const scale=Math.min(1,1600/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);return c.toDataURL('image/jpeg',.85);}finally{URL.revokeObjectURL(u);}}
async function build({w,d,c,mode,fingerprint}){
 if(!window.jspdf?.jsPDF)throw Error('Biblioteca PDF indisponível.');
 const pdf=new window.jspdf.jsPDF({unit:'mm',format:'a4'});if(typeof pdf.autoTable!=='function')throw Error('Biblioteca de tabelas indisponível.');
 const num='OS-'+String(w.os_number).padStart(6,'0'),navy=[20,45,69], warnings=[], top=39,bottom=278;let y=top;
 const preventive=c.hash_version===2&&c.execution_mode==='scheduled_preventive', unsignedApproved=mode==='APROVADO - SEM ARQUIVO ASSINADO';
 const legacy=mode.startsWith('LEGADO'), classification=legacy?'Relatório anterior à implantação das assinaturas eletrônicas':mode;
 const emitted=date(new Date().toISOString());
 function room(h){if(y+h>bottom&&y>top){pdf.addPage();y=top;}}
 function font(size=9,bold=false){pdf.setFont('helvetica',bold?'bold':'normal');pdf.setFontSize(size);pdf.setTextColor(38,52,69);}
 function lines(t,width=180,size=9,bold=false){font(size,bold);return pdf.splitTextToSize(val(t),width);}
 function text(t){for(const l of lines(t)){room(4.5);font();pdf.text(l,15,y+3);y+=4.5;}y+=2;}
 function section(t,following=14){room(10+following);pdf.setFillColor(...navy);pdf.rect(15,y,180,7,'F');font(10,true);pdf.setTextColor(255);pdf.text(t,18,y+4.8);y+=10;}
 function table(rows,head,widths){pdf.autoTable({startY:y,head:head?[head]:[],body:rows.map(row=>row.map(val)),margin:{top,bottom:19,left:15,right:15},styles:{font:'helvetica',fontSize:9,overflow:'linebreak',cellPadding:1.7},headStyles:{fillColor:navy},columnStyles:widths||{},rowPageBreak:'avoid',didParseCell:({cell,section,column})=>{if(section==='body'&&head?.[0]==='Verificação'&&column.index===1){if(cell.raw==='Não conforme')cell.styles.textColor=[165,40,40];if(cell.raw==='Conforme')cell.styles.textColor=[22,115,60];}}});y=pdf.lastAutoTable.finalY+5;}
 function fields(entries){const rows=[];for(let i=0;i<entries.length;i+=2)rows.push([...entries[i],...(entries[i+1]||['—','—'])]);table(rows,null,{0:{cellWidth:27,fontStyle:'bold'},1:{cellWidth:63},2:{cellWidth:27,fontStyle:'bold'},3:{cellWidth:63}});}
 function estimate(rows,widths){return rows.reduce((h,row)=>h+Math.max(...row.map((v,i)=>lines(v,widths[i]-4).length*4))+4,0);}
 const a=c.work_order||{},cl=c.customer||{},eq=c.equipment,r=c.report||{};
 section('01 | Identificação');fields([['OS',num],['Status',w.status==='completed'?'Concluída':w.status==='waiting_approval'?'Aguardando aprovação':'Não concluída'],['Título',a.title],['Tipo',tr(a.maintenance_type)],['Técnico',c.technician?.full_name],['Cliente',cl.name],['Nome fantasia',cl.trade_name],['CNPJ',cl.cnpj],['Endereço',cl.address],['Cidade / UF',[cl.city,cl.state].filter(Boolean).join(' / ')]]);text('Descrição: '+val(a.description));
 section('02 | Equipamento');if(eq)fields([['TAG / Placa',eq.tag],['Nome',eq.name],['Categoria',eq.category],['Localização',eq.location],['Fabricante',eq.manufacturer],['Modelo',eq.model],['Série',eq.serial_number],['Capacidade',eq.capacity]]);else text('Nenhum equipamento vinculado.');
 const report=[['Diagnóstico',r.diagnosis],['Serviço executado',r.service_description],['Materiais utilizados',r.materials_used],['Recomendações',r.recommendations],['Condição final',tr(r.equipment_condition)]];
 section('03 | Relatório técnico',Math.min(estimate(report,[42,138])+9, bottom-top-10));table(report,null,{0:{cellWidth:42,fontStyle:'bold'},1:{cellWidth:138}});
 const currentPhotos=new Map((c.photos||[]).map((f,i)=>[f.id,'F'+String(i+1).padStart(2,'0')]));
 const historicalPhotos=new Map((c.historical_photos||[]).map((f,i)=>[f.id,'H'+String(i+1).padStart(2,'0')]));
 const tasks=c.preventive_tasks||[], revisions=c.preventive_revisions||[];
 const photoRefs=(ids,map)=>ids.map(id=>{if(!map.has(id))throw Error('Referência fotográfica ausente: '+id);return map.get(id);}).join(', ')||'—';
 const taskResult=t=>[t.answer!=null?tr(t.answer):null,t.measured_value!=null?`${t.measured_value} ${t.measurement_unit||''}`.trim():null,t.response_type==='photo'&&t.status==='completed'?'Evidência registrada':null].filter(Boolean).join(' | ')||'—';
 const taskNotes=t=>[t.notes?'Observações: '+t.notes:null,t.justification?'Justificativa: '+t.justification:null].filter(Boolean).join('\n')||'—';
 if(preventive){
  const schedule=c.preventive_schedule, plan=schedule.plan_snapshot||{};
  const day=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||'')?v.split('-').reverse().join('/'):val(v);
  section('04 | Planejamento preventivo',28);
  fields([['Plano',plan.name],['Ocorrência',schedule.occurrence_number],['Data prevista',day(schedule.scheduled_date)],['Geração prevista',day(schedule.generation_date)],['Gerada em',date(schedule.generated_at)],['PMOC',plan.is_pmoc===true?'Sim':plan.is_pmoc===false?'Não':'Não informado']]);
  text('ID do plano: '+val(schedule.maintenance_plan_id));text('ID da programação: '+val(schedule.id));
  section('05 | Atividades preventivas',28);
  const required=tasks.filter(t=>t.required), done=tasks.filter(t=>t.status==='completed');
  text(`Obrigatórias concluídas: ${required.filter(t=>t.status==='completed').length}/${required.length} | Total concluído: ${done.length}/${tasks.length} | Opcionais pendentes: ${tasks.filter(t=>!t.required&&t.status==='pending').length}`);
  if(!tasks.length)throw Error('Nenhuma atividade preventiva encontrada.');
  table(tasks.map(t=>[`${t.position}. ${t.title}\n${t.required?'Obrigatória':'Opcional'} | ${tr(t.response_type)}`,tr(t.status),taskResult(t),taskNotes(t),photoRefs(t.photo_ids||[],currentPhotos)]),['Atividade','Status','Resposta / medição','Observações / justificativa','Fotos'],{0:{cellWidth:48},1:{cellWidth:22},2:{cellWidth:36},3:{cellWidth:54},4:{cellWidth:20}});
  section('06 | Histórico de revisões',20);
  if(!c.rejected_reviews.length&&!revisions.length)text('Nenhuma devolução ou revisão registrada.');
  for(const review of c.rejected_reviews){text('Devolução: '+date(review.created_at)+' | Gestor: '+val(review.reviewed_by));text('Motivo: '+val(review.reason));}
  for(const rev of revisions){const t=rev.task_snapshot;if(!t||!Array.isArray(rev.photos_snapshot))throw Error('Snapshot de revisão incompleto.');room(25);text(`Atividade ${t.position} - ${t.title} | Revisão ${rev.revision_number}`);text('Solicitada em: '+date(rev.requested_at)+' | Gestor: '+val(rev.requested_by));text('Motivo: '+val(rev.reason));text('Execução anterior: '+tr(t.status)+' | '+taskResult(t));text(taskNotes(t));text('Respondida em: '+date(t.answered_at)+' | Concluída em: '+date(t.completed_at));text('Responsável anterior: '+val(t.completed_by||t.answered_by));text('Fotos históricas: '+photoRefs(rev.photos_snapshot.map(f=>f.photo_id),historicalPhotos));}
 }else{
 section('04 | Checklist',28);if(!c.checklists?.length)text('Nenhum checklist registrado.');else{const items=c.checklists.flatMap(l=>l.items||[]);text(`Conformes: ${items.filter(x=>x.answer==='compliant').length} | Não conformes: ${items.filter(x=>x.answer==='non_compliant').length} | Não aplicáveis: ${items.filter(x=>x.answer==='not_applicable').length} | Sem resposta: ${items.filter(x=>!x.answer).length}`);}
 for(const [i,l] of (c.checklists||[]).entries()){room(25);text('Checklist '+(i+1));if(l.notes)text('Observações gerais: '+l.notes);table((l.items||[]).map(x=>[x.question,x.answer?tr(x.answer):'Sem resposta',x.measured_value==null?'—':`${x.measured_value} ${x.measurement_unit||''}`.trim(),x.notes||'—']),['Verificação','Resposta','Medição','Observações'],{0:{cellWidth:80},1:{cellWidth:33},2:{cellWidth:23},3:{cellWidth:44}});}
 }
 function fitted(data,format,x,yy,width,height){const p=pdf.getImageProperties(data),scale=Math.min(width/p.width,height/p.height),iw=p.width*scale,ih=p.height*scale;pdf.addImage(data,format,x+(width-iw)/2,yy+(height-ih)/2,iw,ih);}
 async function gallery(heading,photos,historical=false){
  section(heading,photos.length?69:8);if(!photos.length)text('Nenhuma fotografia registrada.');
  for(let i=0;i<photos.length;i+=2){const pair=photos.slice(i,i+2),cards=[];
   for(const f of pair){let data=null;const code=preventive?(historical?historicalPhotos:currentPhotos).get(f.id):null;const title=(code?code+' | ':'')+tr(f.photo_type);
    try{data=await photoData(f.storage_path,preventive?f.file_size:null);}catch(e){warnings.push('Fotografia indisponível: '+title);}
    const associations=preventive?(historical?revisions.filter(r=>r.photos_snapshot.some(p=>p.photo_id===f.id)).map(r=>`Ativ. ${r.task_snapshot.position}, rev. ${r.revision_number}`):tasks.filter(t=>(t.photo_ids||[]).includes(f.id)).map(t=>`Ativ. ${t.position}`)):[];
    cards.push({data,title,caption:lines([f.caption||'Sem legenda',associations.length?associations.join('; '):preventive?'Evidência geral da OS':null].filter(Boolean).join(' | '),82)});
   }
   const maxLines=Math.max(...cards.map(x=>x.caption.length));room(65+Math.min(maxLines,8)*4);const start=y;
   for(const [j,k] of cards.entries()){const x=15+j*92;font(10,true);pdf.text(k.title,x,start+4);pdf.setDrawColor(220);pdf.rect(x,start+7,88,51);if(k.data)fitted(k.data,'JPEG',x+2,start+9,84,47);else{font();pdf.text('Fotografia indisponível',x+3,start+32);}font();pdf.text(k.caption.slice(0,8),x+2,start+63);}
   y=start+65+Math.min(maxLines,8)*4;for(const k of cards)if(k.caption.length>8)text(k.title+' — continuação da legenda: '+k.caption.slice(8).join(' '));
  }
 }
 if(preventive){await gallery('07 | Evidências vigentes',c.photos);await gallery('08 | Evidências históricas (não vigentes)',c.historical_photos,true);}
 else{const photos=[...(c.photos||[])].sort((a,b)=>['before','during','after'].indexOf(a.photo_type)-['before','during','after'].indexOf(b.photo_type));await gallery('05 | Evidências fotográficas',photos);}
 const signatures=[['technician','Técnico responsável'],['client','Cliente']].map(([key,label])=>({label,s:d[key]}));
 section(preventive?'09 | Assinaturas eletrônicas':'06 | Assinaturas eletrônicas',49);room(49);const sy=y;
 for(const [i,{label,s}] of signatures.entries()){const x=15+i*92;font(10,true);pdf.text(label,x,sy+4);pdf.setDrawColor(210);pdf.rect(x,sy+7,88,29);if(s?.type==='handwritten'){if(!s.signature_base64||s.mime_type!=='image/png')throw Error('Imagem de assinatura ausente ou inválida.');fitted('data:image/png;base64,'+s.signature_base64.replace(/\s/g,''),'PNG',x+2,sy+9,84,25);}else{font();pdf.text(s?.type==='exception'?'Ausência justificada':'Sem assinatura válida',x+44,sy+22,{align:'center'});}}
 y=sy+40;for(const {label,s} of signatures){if(!s)continue;text(label+': '+(s.name||'Ausência justificada')+' | '+date(s.signed_at));text(s.consent_text);if(s.exception_reason)text('Justificativa: '+s.exception_reason);}
 section(preventive?'10 | Integridade e aprovação':'07 | Integridade e aprovação',20);text('Classificação: '+classification);if(d.archived){text('Aprovação: '+date(d.approved_at));text('Identificador do gestor: '+val(d.approved_by));}else if(legacy)text('Conclusão registrada: '+date(w.completed_at)+'; dados consultados na emissão, sem garantia de preservação histórica.');if(unsignedApproved){text('OS aprovada sem arquivo assinado. Dados consultados na emissão; não constituem snapshot definitivo.');text('SHA-256 do conteúdo consultado (não assinado): '+fingerprint);}else{text((preventive&&!d.signatures_ready?'SHA-256 do conteúdo vigente: ':'SHA-256 do conteúdo assinado: ')+(d.content_hash||'Não disponível'));}if(preventive){text('Versão do conteúdo: V2 | Preventiva programada');text('Metadados das fotos conferidos no servidor. O hash não comprova os bytes dos arquivos fotográficos.');}text('O hash identifica o conteúdo registrado, não os bytes deste PDF. Não constitui assinatura digital ICP-Brasil.');if(warnings.length){text('ATENÇÃO: '+warnings.join('; '));if(d.archived||preventive)throw Error('Emissão bloqueada: '+warnings.join('; '));}
 const pages=pdf.getNumberOfPages();for(let i=1;i<=pages;i++){pdf.setPage(i);pdf.setFillColor(...navy);pdf.rect(0,0,210,25,'F');pdf.setTextColor(255);pdf.setFont('helvetica','bold');pdf.setFontSize(15);pdf.text('ATMA FACILITIES',15,11);pdf.setFontSize(10);pdf.text(num+' | RELATÓRIO TÉCNICO',15,19);font(9,true);pdf.text(classification,15,31);pdf.setDrawColor(180);pdf.line(15,282,195,282);font(8);pdf.text('Emissão: '+emitted,15,287);pdf.text(`${i}/${pages}`,195,287,{align:'right'});}
 return {pdf,filename:num+'-'+(d.archived?'arquivado':legacy?'legado':unsignedApproved?'aprovado-sem-arquivo':'rascunho')+'.pdf',warnings};
}
function reset(){if(url)URL.revokeObjectURL(url);url=null;doc=null;$('preview').hidden=true;$('preview').removeAttribute('src');$('open').hidden=true;$('open').removeAttribute('href');$('download').disabled=true;}
async function generate(){if(busy)return;busy=true;reset();$('generate').disabled=true;$('message').textContent='Consultando dados e gerando PDF...';try{const payload=await load();const result=await build(payload);if(payload.fingerprint){const latest=await preventivePayload();if(!latest||latest.fingerprint!==payload.fingerprint||latest.mode!==payload.mode||latest.w.status!==payload.w.status||latest.d.technician?.id!==payload.d.technician?.id||latest.d.client?.id!==payload.d.client?.id)throw Error('Conteúdo ou assinaturas mudaram durante a emissão. Gere novamente.');}doc=result.pdf;filename=result.filename;url=URL.createObjectURL(doc.output('blob'));$('preview').src=url;$('preview').hidden=false;$('open').href=url;$('open').hidden=false;$('download').disabled=false;$('message').textContent='PDF gerado. '+result.warnings.join('; ');}catch(e){$('message').textContent='Falha: '+e.message;}finally{busy=false;$('generate').disabled=false;}}
$('generate').onclick=generate;$('download').onclick=()=>{if(doc)doc.save(filename);};window.addEventListener('pagehide',()=>{if(url)URL.revokeObjectURL(url);});
(async()=>{const {data,error}=await supabase.auth.getUser();if(error||!data.user){location.replace('./login.html');return;}if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id||''))throw Error('OS inválida.');profile=check(await supabase.from('profiles').select('id,role,organization_id').eq('id',data.user.id).single());if(profile.role!=='manager')throw Error('Acesso exclusivo para gestores.');await generate();})().catch(e=>{$('message').textContent=e.message;});