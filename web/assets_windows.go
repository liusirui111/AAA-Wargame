//go:build desktop

package assets

import "embed"

// 编译桌面版时把静态资源随主程序一同打包。
//
//go:embed all:dist
var Files embed.FS
