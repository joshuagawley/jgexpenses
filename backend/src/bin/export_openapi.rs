#[allow(clippy::print_stdout)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let spec = jgexpenses_backend::routes::openapi_spec().to_pretty_json()?;
    println!("{spec}");
    Ok(())
}
