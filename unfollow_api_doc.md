# 小红书取消关注接口文档

## 1. 文档说明

- 来源：当前目录抓包文件 `live_unfollow.mitm` 的提取结果
- 目标接口：小红书 App 内“取消关注”动作对应接口
- 结论依据：共命中 10 条取消关注请求，结构一致，均返回 `200 OK`
- 脱敏说明：文档中的 `oid`、`traceid`、`shield`、`id_token`、`deviceId` 等敏感值均已替换为占位符

## 2. 接口概览

- 接口名称：取消关注
- 请求方法：`GET`
- Host：`edith.xiaohongshu.com`
- Path：`/api/sns/v1/user/unfollow`
- 完整 URL 模板：

```text
https://edith.xiaohongshu.com/api/sns/v1/user/unfollow?oid=user.{target_user_id}&scene=my_follow_page&sub_scene=user_item_follow_btn
```

## 3. 抓包结论

- 抓包中共发现 10 次取消关注请求
- 10 次请求均命中同一路径：`/api/sns/v1/user/unfollow`
- 10 次请求均无请求体
- 10 次请求的 `scene` 固定为 `my_follow_page`
- 10 次请求的 `sub_scene` 固定为 `user_item_follow_btn`
- 10 次响应状态码均为 `200`
- 10 次响应 JSON 结构一致，核心返回字段为：
  - `code`
  - `success`
  - `msg`
  - `data.fstatus`
  - `data.is_spam`

## 4. 请求参数

### Query 参数

| 参数名 | 类型 | 必填 | 示例 | 说明 |
| --- | --- | --- | --- | --- |
| `oid` | string | 是 | `user.6559fa3c0000000002028475` | 被取消关注的目标用户 ID。抓包中固定以 `user.` 前缀拼接用户 ID |
| `scene` | string | 是 | `my_follow_page` | 业务场景。抓包中均来自“我的关注页” |
| `sub_scene` | string | 是 | `user_item_follow_btn` | 子场景。抓包中表示列表项中的关注按钮 |

### Body

该接口为 `GET` 请求，抓包中 `body_text` 始终为空，即：

```text
无请求体
```

## 5. 请求头

以下为抓包中稳定出现的请求头。由于该接口来自移动端 App，部分头部用于鉴权、风控、设备指纹或链路追踪，直接复用过期值通常无法稳定调用。

| Header | 是否稳定出现 | 示例值 | 说明 |
| --- | --- | --- | --- |
| `x-b3-traceid` | 是 | `{trace_id}` | 链路追踪 ID，每次请求不同 |
| `xy-common-params` | 是 | `fid=&gid={gid}&...&id_token={id_token}&did={did}` | 小红书公共参数集合，包含设备、渠道、会话、语言、构建号、鉴权上下文等 |
| `user-agent` | 是 | `Dalvik/2.1.0 ... Version/9.21.0 ...` | Android App UA |
| `shield` | 是 | `{shield_signature}` | 风控/签名相关字段 |
| `referer` | 是 | `https://app.xhs.cn/` | 来源页 |
| `accept-encoding` | 抓包可见 | `gzip, deflate` | 压缩编码 |
| `xy-platform-info` | 抓包可见 | `platform=android&build=9210803&deviceId={device_id}` | 平台与构建信息 |

### `xy-common-params` 中抓到的关键字段

抓包中该 Header 是一个 URL Query String 形式的大字段，包含但不限于以下内容：

| 字段 | 示例 | 说明 |
| --- | --- | --- |
| `platform` | `android` | 平台 |
| `versionName` | `9.21.0` | App 版本 |
| `build` | `9210803` | 构建号 |
| `deviceId` | `{device_id}` | 设备标识 |
| `sid` | `{session_id}` | 会话标识 |
| `gid` | `{gid}` | 设备/分组标识 |
| `lang` | `zh-Hans` | 语言 |
| `tz` | `Asia/Shanghai` | 时区 |
| `x_trace_page_current` | `my_follow_page` | 当前页面 |
| `id_token` | `{id_token}` | 登录/鉴权上下文 |
| `did` | `{did}` | 设备指纹相关字段 |

## 6. 响应结果

### 成功响应示例

```json
{
  "success": true,
  "msg": "",
  "data": {
    "fstatus": "none",
    "is_spam": false
  },
  "code": 0
}
```

### 响应字段说明

| 字段 | 类型 | 示例 | 说明 |
| --- | --- | --- | --- |
| `code` | number | `0` | 业务状态码，抓包中成功均为 0 |
| `success` | boolean | `true` | 是否成功 |
| `msg` | string | `""` | 提示信息，抓包中为空字符串 |
| `data.fstatus` | string | `none` | 取消关注后的关注状态，`none` 可理解为“不再关注” |
| `data.is_spam` | boolean | `false` | 是否被判定为 spam，抓包中均为 `false` |

## 7. 示例请求

### URL 示例

```text
https://edith.xiaohongshu.com/api/sns/v1/user/unfollow?oid=user.{target_user_id}&scene=my_follow_page&sub_scene=user_item_follow_btn
```

### cURL 示例（脱敏）

```bash
curl 'https://edith.xiaohongshu.com/api/sns/v1/user/unfollow?oid=user.{target_user_id}&scene=my_follow_page&sub_scene=user_item_follow_btn' \
  -H 'x-b3-traceid: {trace_id}' \
  -H 'xy-common-params: fid=&gid={gid}&device_model=phone&tz=Asia%2FShanghai&channel=share_package_common&versionName=9.21.0&deviceId={device_id}&platform=android&sid={session_id}&project_id=ECFAAF&x_trace_page_current=my_follow_page&id_token={id_token}&build=9210803&did={did}' \
  -H 'user-agent: Dalvik/2.1.0 (Linux; Android 12; ...)' \
  -H 'shield: {shield_signature}' \
  -H 'referer: https://app.xhs.cn/' \
  -H 'accept-encoding: gzip, deflate'
```

## 8. 业务语义判断

基于抓包结果，可以较高置信度判断：

- 当用户在“小红书 App -> 我的关注页”点击某个用户条目的“已关注/关注按钮”后，会发起该请求
- 接口通过 `oid=user.{target_user_id}` 指定被取消关注的目标用户
- 成功后返回 `data.fstatus = "none"`，表示当前关系已从“已关注”变为“未关注”

## 9. 风险与注意事项

- 该接口虽然是 `GET`，但明显依赖移动端上下文，不是一个可直接裸调的开放接口
- `xy-common-params`、`shield`、设备参数、登录态参数缺失或过期时，大概率会请求失败或触发风控
- `x-b3-traceid` 更偏向链路追踪字段，通常可变
- 如果后续需要做自动化复现，建议继续补抓失败响应样本，以确认鉴权失败、频控失败和参数错误时的返回格式

## 10. 证据文件

- 原始抓包文件：`live_unfollow.mitm`
- 通用提取结果：`unfollow_extract.json`
- 取消关注接口提取结果：`unfollow_compare.json`
