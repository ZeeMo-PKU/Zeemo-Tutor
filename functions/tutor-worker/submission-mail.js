'use strict';

const ADDRESS = /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i;

function readMailConfig(env) {
  const { TUTOR_MAIL_FROM: from, TUTOR_MAIL_TO: to, TUTOR_MAIL_PASSWORD: password,
    TUTOR_MAIL_TEACHER_UID: teacher, TUTOR_MAIL_START_AT: start } = env;
  let site;
  try { site = new URL(env.TUTOR_SITE_URL); } catch { return null; }
  if (site.protocol !== 'https:' || site.username || site.password) return null;
  if (!ADDRESS.test(from ?? '') || !ADDRESS.test(to ?? '') || !password ||
      !/^[\w-]{1,64}$/.test(teacher ?? '') || !start || !Number.isFinite(Date.parse(start))) return null;
  return { site: site.origin, from, to, password, teacher, enabledSince: new Date(start).toISOString() };
}

async function sendSubmissionMail(rpc, config) {
  const job = await rpc('tutor_claim_submission_mail', {
    target_teacher: config.teacher, enabled_since: config.enabledSince,
  });
  if (!job) return;

  let delivered = false;
  try {
    const transport = require('nodemailer').createTransport({
      host: 'smtp.qq.com', port: 465, secure: true,
      auth: { user: config.from, pass: config.password },
      connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 12000,
      disableFileAccess: true, disableUrlAccess: true,
    });
    const info = await transport.sendMail({
      from: { name: '作业批改', address: config.from },
      to: config.to,
      subject: '有学生提交了新作业',
      text: '有一份新作业已提交。请登录「作业批改」查看提交内容。\n\n' + config.site,
      messageId: '<submission-' + job.submission_id + '@' + new URL(config.site).hostname + '>',
    });
    delivered = info.accepted.length === 1;
  } catch (failure) {
    console.warn('Submission email failed', failure.code || 'UNKNOWN');
  }

  await rpc('tutor_finish_submission_mail', {
    target: job.submission_id, lease: job.lease_id, delivered,
  });
}

module.exports = { readMailConfig, sendSubmissionMail };
