//! 只为 Islet 提供便于辨认的主机别名。它可以重名，不用于标识账号、认证或授权。

// 已经分配过的名字需要在后续版本中继续有效。
const NAMES: &[&str] = &[
    "Abby", "Adam", "Adrian", "Alex", "Alice", "Amber", "Amy", "Anna", "Arthur", "Audrey", "Ava", "Ben",
    "Blake", "Brooke", "Caleb", "Cara", "Chloe", "Claire", "Clara", "Cole", "Daisy", "Daniel", "David",
    "Dylan", "Eden", "Ella", "Elliot", "Emily", "Emma", "Ethan", "Eva", "Evan", "Felix", "Finn", "Flora",
    "Grace", "Hannah", "Harry", "Hazel", "Henry", "Holly", "Hugo", "Iris", "Ivy", "Jack", "Jade", "James",
    "Jane", "Jasper", "Julia", "June", "Kate", "Laura", "Leo", "Liam", "Lily", "Logan", "Lucas", "Lucy",
    "Luke", "Mason", "Max", "Maya", "Mia", "Miles", "Milo", "Nina", "Noah", "Nora", "Oliver", "Olivia",
    "Owen", "Paige", "Parker", "Pearl", "Penny", "Quinn", "Rhys", "Riley", "Robin", "Rose", "Ruby", "Ryan",
    "Sam", "Sarah", "Sophie", "Stella", "Theo", "Thomas", "Toby", "Violet", "Will", "Wyatt", "Zach", "Zara",
    "Zoe",
];

pub fn valid(name: &str) -> bool {
    // 旧版已保存的别名沿用到本人确认更换，避免升级自动改名。
    NAMES.contains(&name)
        || name.strip_prefix("islet-").is_some_and(|suffix| {
            suffix.len() == 16 && suffix.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        })
}

pub fn generate(previous: &str) -> String {
    let skip = NAMES.iter().position(|name| *name == previous).unwrap_or(NAMES.len());
    let count = NAMES.len() - usize::from(skip < NAMES.len());
    // SAFETY: 固定的非空候选范围，仅传入一个整数。系统均匀抽样，跳过当前名字。
    let index = unsafe { libc::arc4random_uniform(count as u32) } as usize;
    NAMES[index + usize::from(index >= skip)].to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn distinct_english_names_and_no_immediate_repeats() {
        assert!(NAMES.len() > 1);
        let mut seen = HashSet::new();
        for &name in NAMES {
            assert!(seen.insert(name));
            assert!(name.as_bytes()[0].is_ascii_uppercase());
            assert!(name[1..].bytes().all(|c| c.is_ascii_lowercase()));
            assert!(valid(name));
            let changed = generate(name);
            assert_ne!(name, changed);
            assert!(NAMES.contains(&changed.as_str()));
        }
        for previous in ["", "islet-0123456789abcdef"] {
            assert!(NAMES.contains(&generate(previous).as_str()));
        }
    }
}
