<?php

namespace Pepperoni\Cucumber;

use Behat\Behat\Context\Context;
use Behat\Behat\Tester\Exception\PendingException;

class Steps implements Context
{
    /**
     * @When I ...
     */
    public function whenI(): void
    {
        throw new PendingException();
    }

    /**
     * @Then ...
     */
    public function then(): void
    {
        throw new PendingException();
    }
}
