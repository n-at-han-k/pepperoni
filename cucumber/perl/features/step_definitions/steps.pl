use strict;
use warnings;

use Test::BDD::Cucumber::StepFile;

When qr/^I \.\.\.$/, sub { 1 };
Then qr/^\.\.\.$/, sub { 1 };
