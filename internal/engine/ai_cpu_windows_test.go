package engine

import (
	"syscall"
	"testing"
	"time"
)

// Windows 进程时间以一百纳秒为单位，累计多次开局以减小系统计时粒度的影响。
func BenchmarkAILargeCPU8(b *testing.B) {
	handle, err := syscall.GetCurrentProcess()
	if err != nil {
		b.Fatal(err)
	}
	cpu := func() uint64 {
		var created, exited, kernel, user syscall.Filetime
		if err := syscall.GetProcessTimes(handle, &created, &exited, &kernel, &user); err != nil {
			b.Fatal(err)
		}
		ticks := func(v syscall.Filetime) uint64 { return uint64(v.HighDateTime)<<32 | uint64(v.LowDateTime) }
		return ticks(kernel) + ticks(user)
	}
	m := aiMeasuredField(b)
	var used uint64
	for b.Loop() {
		b.StopTimer()
		s := New(m)
		b.StartTimer()
		start := cpu()
		for range 8 {
			s.Step("red")
		}
		used += cpu() - start
	}
	b.ReportMetric(float64(used)*100/float64(time.Millisecond)/float64(b.N), "ms-CPU/op")
}
