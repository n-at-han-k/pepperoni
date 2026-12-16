package pepperoni

import (
	"testing"

	"github.com/cucumber/godog"
)

func initializeScenario(sc *godog.ScenarioContext) {
	sc.When(`I ...`, func() error { return nil })
	sc.Then(`...`, func() error { return nil })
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
