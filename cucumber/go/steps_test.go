package pepperoni

import (
	"testing"

	"github.com/cucumber/godog"
)

func initializeScenario(sc *godog.ScenarioContext) {
	sc.When(`I ...`, func() error { return godog.ErrPending })
	sc.Then(`...`, func() error { return godog.ErrPending })
}

func TestFeatures(t *testing.T) {
	suite := godog.TestSuite{
		ScenarioInitializer: initializeScenario,
		Options: &godog.Options{
			Format:   "pretty",
			Paths:    []string{"../features"},
			TestingT: t,
		},
	}
	if suite.Run() != 0 {
		t.Fatal("failed")
	}
}
