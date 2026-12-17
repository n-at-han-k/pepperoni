use cucumber::{then, when, World};

#[derive(Debug, Default, World)]
pub struct PepperoniWorld;

#[when(expr = "I ...")]
async fn when_i(_world: &mut PepperoniWorld) {
    unimplemented!("pending step");
}

#[then(expr = "...")]
async fn then_(_world: &mut PepperoniWorld) {
    unimplemented!("pending step");
}

#[tokio::main]
async fn main() {
    PepperoniWorld::run("features").await;
}
