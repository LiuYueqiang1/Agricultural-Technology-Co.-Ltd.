# 070演示方案推送接收服务

仅接收070两份合成方案，不提供客户查看页面。签名密钥须独立配置，禁止复用正式价格推送密钥或管理台口令解密密钥。代码、测试与部署包均不含实际口令、密钥或客户数据。

部署前重新核对官网current、Nginx、Node与8793端口，记录正式价格文件SHA256。Node需支持内置`node:sqlite`，先在实际服务器验证。新增服务使用独立低权限账号，状态数据放在`/var/lib/xydf-proposal-push-080`，不进入webroot、源码包或Git。

独立release结构：`/opt/xydf-proposal-push-080/releases/<唯一编号>`，包含`server.mjs`、`handler.mjs`、`store.mjs`、`protocol.mjs`和`.source-commit`；current指向新release。既有官网current与8787服务不切换、不重启。

配置`/etc/xydf-proposal-push-080.env`只含`XYDF_PROPOSAL_PUSH_SECRET`，权限0600、root所有。通过隐藏标准输入安装，不在命令参数、临时源码、终端回显或日志里出现密钥。部署环境配置不是本仓库文件。

复用本目录systemd模板。先启动独立服务并核对本机健康、缺签名401和本机接口范围，再备份原Nginx配置，把`nginx-snippet.conf`放到`/etc/nginx/snippets/xydf-proposal-push-080.conf`，只在已有xydf HTTPS服务器块中增加对应include。执行nginx语法检查，通过后重载；失败则恢复配置备份，不扩大22或8793公网端口。

管理台开启`XYDF_PROPOSAL_PUSH_REVISION=080`、配置同一独立密钥并私有部署后，通过`POST /api/website-proposals-demo`提交`{confirmed:true,passcode:...}`。只用070-V1/V2口令。该接口在管理台服务器上发送到官网固定地址，返回官网持久化读回的修订和摘要；浏览器不接收签名正文、口令校验摘要或密钥。

接收端`POST /api/proposal-publish-080`验证用途绑定的HMAC、5分钟时限、128KiB正文上限、完整070编号、实际demo标记、字段白名单和版本。相同修订同摘要可重试，不同摘要或旧修订拒绝。方案、口令索引及回执同一SQLite事务写入；提交后读取存储内容重新计算摘要才返回成功。

`GET /api/proposal-push-health`只返回通用健康和演示范围。没有方案列表或客户读取接口。后续客户页和权限操作按079的第2、3小步接入，不能把当前接收健康地址当成客户方案入口。

回退：停止新服务、恢复Nginx备份并语法检查后重载，关闭管理台推送开关。保留独立状态数据库供核对，不删除正式价格文件或D1记录。数据恢复不能把被撤销的旧授权重新开放。

离线验证：

```text
node --test server/proposal-publications/tests/receiver.test.mjs
node --test server/tests/quote-service.test.mjs
```

管理台`lib/proposal-push-protocol.mjs`与本服务`protocol.mjs`是同一份合同，发布前核对两份文件SHA256相同。管理台与独立接收端的联合回归见相邻管理台工作区`scripts/verify-proposal-push-080.mjs`。
