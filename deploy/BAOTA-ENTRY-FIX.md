# 当前宝塔启动入口修复

适用：/www/wwwroot/office-hub，Nginx8082，API8788，现有JSON数据。

上传本包并解压到项目根目录。只新增backend/baota-start.cjs、deploy/baota-runtime.json，不修改账号、数据、密钥或现有server.js。

宝塔启动文件改为：/www/wwwroot/office-hub/backend/baota-start.cjs。
运行目录：/www/wwwroot/office-hub。
Node版本：v24.16.0，项目端口8788，实例数1，运行用户www。

启动入口从deploy/baota-runtime.json读取已验证的配置，显式设置端口、生产模式、来源白名单、JSON驱动以及项目根目录下的data。配置覆盖同名环境变量，避免未传参时退回8787。不会创建第二个调度器；继续使用原server.js。

HTTP临时模式仅用于当前IP访问，没有传输加密。配置HTTPS时同步修改origin并设allowHttpLogin为false。未来迁移MySQL时须修改storage为mysql并提供相应MySQL环境变量。

先只上传、保存启动文件设置，不要点击启动。现有root PM2 office-hub已恢复运行，应保留到配置确认完成。两个实例无法同时使用同一data目录。实际接管需先核对宝塔保存的启动文件与运行用户，安排短暂停机；接管后确认8788健康、登录正常及宝塔显示运行，并重新核对该管理方式的开机自启。

不要将旧的server进程8787端口占用日志，直接当作更新入口后的启动错误。查看新增时间点的宝塔项目日志，日志首行应有baota.config及port:8788。先不升级PM2、不停止其他网站。
