fn main() {
    let args: Vec<String> = std::env::args().collect();
    if !(3..=4).contains(&args.len()) {
        eprintln!("usage: screenshot_fixtures <tracks folder> <output folder> [track limit]");
        std::process::exit(1);
    }
    let limit = match args.get(3).map(|raw| raw.parse::<usize>()) {
        Some(Ok(limit)) => Some(limit),
        Some(Err(_)) => {
            eprintln!("the track limit must be a whole number");
            std::process::exit(1);
        }
        None => None,
    };
    match app_lib::screenshot_fixture::write_fixtures(&args[1], &args[2], limit) {
        Ok(count) => println!("analysed {count} tracks into {}", args[2]),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
