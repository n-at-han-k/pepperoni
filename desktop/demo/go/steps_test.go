package pepperoni

import (
	"os"
	"testing"

	"github.com/cucumber/godog"
	"github.com/cucumber/godog/colors"
	"github.com/spf13/pflag"
)

var opts = godog.Options{
	Output: colors.Colored(os.Stdout),
	Format: "progress",
}

func init() {
	godog.BindCommandLineFlags("godog.", &opts)
}

func initializeScenario(sc *godog.ScenarioContext) {
	sc.When(`I ...`, func() error { return godog.ErrPending })
	sc.Then(`...`, func() error { return godog.ErrPending })
}

func TestMain(m *testing.M) {
	pflag.Parse()
	opts.Paths = pflag.Args()
	if len(opts.Paths) == 0 {
		opts.Paths = []string{"features"}
	}

	status := godog.TestSuite{
		Name:                "pepperoni",
		ScenarioInitializer: initializeScenario,
		Options:             &opts,
	}.Run()
	if status != 0 {
		os.Exit(status)
	}
	os.Exit(m.Run())
}
