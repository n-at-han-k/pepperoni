from behave import then, when
from behave.api.pending_step import StepNotImplementedError


@when("I ...")
def when_i(context):
    raise StepNotImplementedError()


@then("...")
def then_(context):
    raise StepNotImplementedError()
