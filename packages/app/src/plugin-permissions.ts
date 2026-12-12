/**
 * Plugin capability detection.
 *
 * Third-party packages are plain JavaScript plus optional assets. The host
 * cannot ask the Android permission system which of those a package uses, so
 * it inspects the installed text files (entry bundle, Java/Kotlin adapters,
 * manifests, README) for the APIs and permission names they reference. The
 * result is shown read-only in the plugin detail sheet. It is a best-effort
 * capability report, not a security boundary: plugins share the host JS
 * environment.
 */

export type PluginPermissionKey =
  | 'ui' | 'notes' | 'local' | 'network'
  | 'usage' | 'notification-listener' | 'notifications'
  | 'calendar' | 'alarm' | 'boot'
  | 'camera' | 'microphone' | 'location' | 'contacts' | 'sms' | 'phone'
  | 'files' | 'clipboard' | 'accessibility' | 'shizuku'
  | 'sensors' | 'health' | 'secrets' | 'bluetooth'

export interface PluginPermissionInfo {
  readonly key: PluginPermissionKey
  readonly label: string
  readonly detail: string
}

interface PermissionDefinition extends PluginPermissionInfo {
  readonly pattern: RegExp
}

const DEFINITIONS: readonly PermissionDefinition[] = [
  {
    key: 'ui', label: '界面挂载',
    detail: '在 App 内注册卡片、侧边栏入口或全屏面板。',
    pattern: /ctx\.ui|registerMount\s*\(|registerSlot\s*\(/,
  },
  {
    key: 'notes', label: '笔记读写',
    detail: '读取工作区笔记内容，并可创建或修改笔记。',
    pattern: /ctx\.storage|ctx\.get\(\s*["']storage|createNote\s*\(|updateNote\s*\(|deleteNote\s*\(/,
  },
  {
    key: 'local', label: '本地数据',
    detail: '在设备上保存插件自己的状态（localStorage / IndexedDB）。',
    pattern: /localStorage|indexedDB/,
  },
  {
    key: 'network', label: '网络与 AI',
    detail: '发起网络请求或调用你配置的 AI 服务；相关内容会发送给对应服务商。',
    pattern: /ctx\.aiTools|ctx\.aiGateway|ctx\.get\(\s*["']aiGateway|fetch\s*\(|XMLHttpRequest|WebSocket\s*\(/,
  },
  {
    key: 'usage', label: '使用情况访问',
    detail: '读取前台应用与每个应用的使用时长（Android「使用情况访问」权限）。',
    pattern: /PACKAGE_USAGE_STATS|UsageStatsManager|queryUsageStats|LeafAppTimeTrackerNative/,
  },
  {
    key: 'notification-listener', label: '通知使用权',
    detail: '读取系统通知的标题与正文（Android「通知使用权」）。',
    pattern: /NotificationListenerService|LeafNotificationCounterNative|notificationPosted|BIND_NOTIFICATION_LISTENER_SERVICE/,
  },
  {
    key: 'notifications', label: '通知发送',
    detail: '在系统通知栏显示提醒（Android 通知权限）。',
    pattern: /POST_NOTIFICATIONS|NotificationManager|NotificationCompat|notifyThreshold/,
  },
  {
    key: 'calendar', label: '日历读写',
    detail: '读取或写入系统日历事件（Android 日历权限）。',
    pattern: /CalendarContract|READ_CALENDAR|WRITE_CALENDAR|LeafDateReminderNative/,
  },
  {
    key: 'alarm', label: '闹钟与后台定时',
    detail: '注册系统闹钟或后台定时任务；精确闹钟需要单独授权。',
    pattern: /AlarmManager|SCHEDULE_EXACT_ALARM|setExactAndAllowWhileIdle|setInexactRepeating/,
  },
  {
    key: 'boot', label: '开机自启',
    detail: '设备重启后恢复插件任务。',
    pattern: /RECEIVE_BOOT_COMPLETED|BootReceiver/,
  },
  {
    key: 'camera', label: '相机',
    detail: '打开相机或拍摄照片。',
    pattern: /\bCAMERA\b|getUserMedia|type=["']file["'][^>]*capture|capture=["'](?:camera|environment|user)/,
  },
  {
    key: 'microphone', label: '麦克风',
    detail: '录制音频或采集声音。',
    pattern: /\bRECORD_AUDIO\b|MediaRecorder|AudioRecord/,
  },
  {
    key: 'location', label: '位置',
    detail: '获取设备位置。',
    pattern: /ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION|navigator\.geolocation|Geolocation/,
  },
  {
    key: 'contacts', label: '联系人',
    detail: '读取或写入系统联系人。',
    pattern: /READ_CONTACTS|WRITE_CONTACTS|ContactsContract/,
  },
  {
    key: 'sms', label: '短信',
    detail: '读取或发送短信。',
    pattern: /READ_SMS|SEND_SMS|SmsManager/,
  },
  {
    key: 'phone', label: '电话',
    detail: '读取电话状态或拨打电话。',
    pattern: /READ_PHONE_STATE|CALL_PHONE|TelephonyManager/,
  },
  {
    key: 'files', label: '文件访问',
    detail: '读取或写入设备上的文件与导出目录。',
    pattern: /ACTION_OPEN_DOCUMENT|ACTION_CREATE_DOCUMENT|showOpenFilePicker|showSaveFilePicker|FileReader|FileOutputStream|FileInputStream/,
  },
  {
    key: 'clipboard', label: '剪贴板',
    detail: '读取或写入系统剪贴板。',
    pattern: /navigator\.clipboard|ClipboardManager/,
  },
  {
    key: 'accessibility', label: '屏幕控制',
    detail: '读取屏幕内容或模拟点击（无障碍 / 屏幕桥）。',
    pattern: /AccessibilityService|dispatchGesture|performGlobalAction|ctx\.screen/,
  },
  {
    key: 'shizuku', label: 'Shizuku 系统权限',
    detail: '通过 Shizuku 执行系统级操作。',
    pattern: /\bShizuku\b|ctx\.shizuku|shizukuPlugin/,
  },
  {
    key: 'sensors', label: '运动传感器',
    detail: '读取计步器等身体活动传感器（Android「身体活动」权限）。',
    pattern: /TYPE_STEP_COUNTER|SensorManager|ACTIVITY_RECOGNITION|LeafHealthNative|pedometer/,
  },
  {
    key: 'health', label: '健康数据',
    detail: '读取系统健康平台中的健康与运动数据。',
    pattern: /HealthConnect|healthConnect|android\.app\.health/,
  },
  {
    key: 'secrets', label: '安全密钥存储',
    detail: '读写宿主提供的安全密钥存储（用于设备授权令牌等）。',
    pattern: /ctx\.secrets|secretsPlugin|KeyStore|keystore/,
  },
  {
    key: 'bluetooth', label: '蓝牙',
    detail: '连接附近的蓝牙设备。',
    pattern: /\bBLUETOOTH|BluetoothAdapter|BluetoothDevice/,
  },
]

const definitions = new Map(DEFINITIONS.map(item => [item.key, item]))

export function isPluginPermissionKey(value: unknown): value is PluginPermissionKey {
  return typeof value === 'string' && definitions.has(value as PluginPermissionKey)
}

export function resolvePermissions(keys: readonly string[] | undefined): PluginPermissionInfo[] {
  const seen = new Set<string>()
  const result: PluginPermissionInfo[] = []
  for (const key of keys ?? []) {
    if (!isPluginPermissionKey(key) || seen.has(key)) continue
    seen.add(key)
    const item = definitions.get(key) as PermissionDefinition
    result.push({ key: item.key, label: item.label, detail: item.detail })
  }
  return result
}

/** Keys whose presence should be surfaced as a warning rather than a capability. */
export function isSensitivePermission(key: PluginPermissionKey): boolean {
  return key !== 'ui' && key !== 'local'
}

export function detectPermissions(texts: Iterable<string>): PluginPermissionKey[] {
  const keys = new Set<PluginPermissionKey>()
  for (const text of texts) {
    if (!text) continue
    for (const definition of DEFINITIONS) {
      if (keys.has(definition.key)) continue
      if (definition.pattern.test(text)) keys.add(definition.key)
    }
  }
  return [...keys]
}
