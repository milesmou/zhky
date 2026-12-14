package main

import (
	"log"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/updater"

	"zhky/internal/storage"
)

func main() {
	mygo.Updater.SetSource(newMirrorUpdateSource("milesmou/ZHKY"))

	mygo.Use(updater.New(updater.Options{
		Language: "zh-Hans",
	}))

	mygo.Bind(NewBackend())

	var mainWin *mygo.Window

	mygo.App.WhenReady(func() {
		if !mygo.App.RequestSingleInstanceLock() {
			mygo.App.Quit()
			return
		}

		storage.InitLog()
		mygo.Theme.SetSource(mygo.ThemeSource(storage.LoadTheme()))
		background := "#EAF0EF"
		if mygo.Theme.IsDark() {
			background = "#181D24"
		}

		updater.OnChange(func() {
			_ = UpdaterState.Broadcast(currentUpdaterStatus())
		})

		mygo.App.OnSecondInstance(func(_ []string, _ string) {
			if mainWin == nil || !mainWin.IsVisible() {
				return
			}
			if mainWin.IsMinimized() {
				mainWin.Restore()
			}
			mainWin.Show()
			mainWin.Focus()
		})

		mainWin = mygo.NewWindow(mygo.WindowOptions{
			Title:           "数据质检中心",
			TitleBarStyle:   mygo.TitleBarHidden,
			TitleBarHeight:  36,
			URL:             "/",
			Width:           1125,
			Height:          690,
			MinWidth:        885,
			MinHeight:       540,
			Hidden:          true,
			BackgroundColor: background,
		})

		mainWin.Page().OnContextMenu(func(e *mygo.ContextMenuEvent) {
			e.PreventDefault()
		})

		mainWin.OnReadyToShow(func() {
			mainWin.Show()
		})
	})

	if err := mygo.App.Run(); err != nil {
		log.Fatalf("启动数据质检中心失败：%v", err)
	}
}
