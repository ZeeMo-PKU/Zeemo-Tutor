-- 在控制台创建账号后，将下面的 UID 替换为实际用户 UID；仅管理员执行。
-- 先插入教师，再插入学生。示例名称可修改。
insert into public.tutor_profiles(uid,display_name,role,teacher_id)
values ('REPLACE_TEACHER_UID','老师','teacher',null);
insert into public.tutor_profiles(uid,display_name,role,teacher_id)
values ('REPLACE_STUDENT_A_UID','测试学生A','student','REPLACE_TEACHER_UID'),
       ('REPLACE_STUDENT_B_UID','测试学生B','student','REPLACE_TEACHER_UID');
