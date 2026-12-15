export async function grade(app,auth,id){
 const session=await auth.getSession();
 if(session.error)throw Error(session.error.message);
 const token=session.data?.session?.access_token||session.data?.session?.accessToken;
 if(!token)throw Error('请重新登录后再尝试 AI 批改');
 const res=await app.callFunction({name:'tutor-grade',data:{submission_id:id,access_token:token}});
 if(res.error)throw Error(res.error.message||'云函数调用失败');
 let result=res.result??res.data?.result??res.data;
 if(typeof result==='string')result=JSON.parse(result);
 if(!result?.ok)throw Error(result?.error||'AI 未完成，请刷新后检查状态');
}
