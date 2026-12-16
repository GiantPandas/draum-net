# **ROUNDS (PC) – Game rounds, cards, and ballistic system**

**ROUNDS**

A physics-based, 2D, multiplayer shooter where players progressively modify their weapons and abilities through a card-selection system.

The central idea is that ROUNDS isn't simply about choosing cards that increase damage. Cards fundamentally change how projectiles behave, how they interact with the environment, and how players control space.

The ballistic system is particularly important because bullets are physical objects with velocity, trajectories, collision behavior, and special properties. The cards modify those properties, creating combinations that can dramatically change how a match plays.

## **1. How a match and its rounds work**

A standard match is a best-of-five series. Each individual round is a free-for-all deathamatch, or team deathmatch.

The basic progression is:

1. **Start the round**

   Players spawn randomly thoughout a 2D arena. They begin with their base weapon, movement abilities, health, and defensive block ability.
2. **Fight**

   Players move, jump, shoot, and block. The objective is to eliminate the opponents while avoiding being knocked off the map or hit by projectiles.
3. **Determine the round winner**

   Last Player, or Last Team standing wins.
4. **Award a card to the losers**

   The losing players gets a selection of upgrade cards. They choose one, and its effects are permanently added to their character for the remainder of the match.
5. **Start the next round**

   All players return to the arena. The winners retains their existing build, while the losers now have an additional upgrade.
6. **Continue until the match is decided**

   The process repeats until one player or team wins three rounds. Card builds reset between matches.

This creates a catch-up mechanic: losing gives you more opportunities to become powerful. The longer a match goes on, the more unusual and potentially unbalanced the two builds become.

## **2. How the card system works**

Cards are essentially permanent modifications to your character and weapon. They aren't cards you play during combat, and you don't have to activate most of them manually.

Instead, selecting a card changes your underlying gameplay attributes or adds a new behavior to your character.

7

### **Card selection**

After losing a round, you're presented with a selection of available upgrades. You choose one, and its effects are applied immediately.

There are several broad categories:

| Category        | What it modifies                        |
| --------------- | --------------------------------------- |
| Bullet cards    | Projectile properties and behavior      |
| Block cards     | Defensive ability and its effects       |
| Active utility  | Abilities triggered by specific actions |
| Passive utility | Persistent character attributes         |

The interesting part is that these modifications accumulate. You aren't replacing your previous card with a new one. You're building on top of everything you've already selected.

Some cards can also be selected multiple times, allowing certain effects to stack.

### **Why the cards are interesting**

Cards frequently introduce trade-offs.

For example:

- More bullets, but less damage per bullet.
- Faster projectiles, but slower firing.
- More damage, but longer reload times.
- More projectile bounces, but reduced damage.

This means choosing a card isn't necessarily about picking the strongest individual upgrade. It's about finding an upgrade that complements your existing build.

## **3. The ballistic system – how bullets work**

This is arguably the most interesting part of ROUNDS.

The weapon system is built around projectiles that have their own properties and behaviors. Cards can modify these properties, sometimes changing the fundamental way a projectile functions.

Think of every bullet as an object with a collection of attributes and behaviors.

### **A. Core projectile attributes**

A projectile has several important characteristics:

| Attribute       | Description                                               |
| --------------- | --------------------------------------------------------- |
| Damage          | How much health it removes on impact                      |
| Velocity        | How quickly it travels                                    |
| Size            | Its collision radius and hitbox                           |
| Quantity        | How many projectiles are fired per attack                 |
| Spread          | How projectiles are distributed when fired                |
| Bounce count    | How many times it can ricochet                            |
| Knockback       | How much force it applies to the opponent                 |
| Lifetime        | How long it remains active                                |
| Special effects | Additional behaviors such as poison, explosions or homing |

These attributes can be modified independently by different cards.

### **B. Cards that modify projectile behavior**

Here are some particularly interesting examples from the original PC game.

**Big Bullet**

Increases projectile size, making bullets much easier to hit with. This effectively increases their collision area, rather than simply increasing their damage.

Hitbox modification

**Fastball**

Increases projectile speed by 250%, but reduces attack speed by 50%. Bullets travel much faster, giving opponents less time to react.

Velocity modification

**Ricochet**

Adds two projectile bounces and causes bullets to lose half their speed when bouncing. This changes how projectiles interact with arena geometry.

Collision modification

**Explosive Bullets**

Makes projectiles explode on impact. This adds an area-of-effect damage behavior to the projectile, rather than limiting its impact to a direct hit.

Impact behavior

**Target Bounce**

Makes projectiles home toward the opponent after bouncing, adding an element of target tracking to the ballistic behavior.

Guidance modification:

**Poison**

Changes damage delivery so that bullets deal damage over time. It also increases total damage by 60%.

Damage behavior

These are examples of actual vanilla card effects, not hypothetical upgrades.


### **C. Projectile combinations and emergent behavior**

The real depth comes from combining cards.

Cards don't necessarily operate in isolation. Their effects can interact to produce completely different weapons.

Here are some examples:

**Build 1: The Railgun**


- Fastball
- Combine
- Steady Shot

**Result:** A high-speed, high-damage projectile that can eliminate opponents extremely quickly. The trade-off is a slower firing cycle and reduced ammunition.

**Build 2: The Ricochet Hunter**


- Ricochet
- Target Bounce
- Mayhem

**Result:** Projectiles bounce around the arena, gaining opportunities to redirect toward the opponent. Instead of needing to aim directly at the enemy, you can use the environment to create attack angles.

**Build 3: The Bullet Storm**


- Barrage
- Spray
- Explosive Bullets

**Result:** A large volume of projectiles fills the screen. Individual bullets are weaker, but the sheer number of projectiles creates an enormous amount of coverage and explosive potential.

**Build 4: The Guided Missile**


- Big Bullet
- Target Bounce
- Mayhem

**Result:** Large projectiles ricochet around the environment and can eventually home toward the opponent. Their increased size makes them difficult to avoid.

The combinations are what make ROUNDS so entertaining. A weapon that started as a basic projectile shooter can eventually become something resembling a grenade launcher, shotgun, guided missile system, or railgun.&#x20;


## **4. How projectile physics interact with the arena**

The arena isn't just a backdrop. It actively participates in the ballistic system.

[Rounds Press kit — Landfall](https://images.openai.com/static-rsc-4/6aiIYHRdiaPuAlg8PHF6ny6zMdDyOXR2Gubz0CEMSPHPUf1FnSY9KWDXaAdZHCk7l5etGWgG_CABvOW1O5NmsOFXOUyl36cF5U3Q97_OHeggndt-0KLen0k4ATlG-dLnrNDlbXwHaj0X5Xi4yN9PHtgy6z-eV_knbvJsAD_tyZw?purpose=inline)

[Rounds - Steam Código de Resgate digital - CardLândia](https://images.openai.com/static-rsc-4/dwBbhXxr3hNYJTj3uu-7lUS0QPHvbeKbWPuHtcKQWXFzZmXL7HK7GhzDHVL548jkQ9SkqnlRmUBwVADprI09DBOcGC8e0f_BjpK9sgygjX2JdmHTdZNQzY5UP49Tx_iMg_DFID1Ls3x9NNKfqhvZPa3Zat3EFpKv4wy7Q_FZaIE?purpose=inline)

[Steam Community :: ROUNDS](https://images.openai.com/static-rsc-4/XLaH0GdwPlcWMQwVuiqLGfKzcd3Hl0jF912zw3IdZ513KghCjAI-YpKKoiX8YKVUerWdYzkBf8FMZJ3n-ZTubHY4UlSzzDKzC2qMUQcZC5HBCwnd_ZqsW_ukkHKOWiBZyNaVDoNUuZAi9LuvisjitnRzl5jMPJ7CECJJyry-LvU?purpose=inline)

10

There are several important interactions:

**Wall collisions:** Projectiles can interact with arena surfaces. Bounce modifications allow them to ricochet rather than simply disappearing after their initial collision.

**Player collisions:** Projectiles can damage, stun, poison, or push opponents depending on their modifications.

**Explosion collisions:** Explosive projectiles introduce area-based effects, making proximity to the impact point important.

**Projectile guidance:** Certain cards introduce homing behavior, allowing bullets to adjust their direction after bouncing.

**Environmental positioning:** Players can use platforms, walls, and other geometry to influence how they approach or avoid incoming attacks.

This creates a situation where aiming isn't just about pointing your weapon at the opponent. It's about understanding how your projectile will behave after leaving the weapon.

## **5. The important design takeaway**

What makes ROUNDS particularly interesting is that its card system operates as a weapon-construction system.

Rather than simply increasing a damage number, cards modify different stages of a projectile's lifecycle.

**The projectile lifecycle**

**1. Weapon firing**

Fire rate, ammunition, number of projectiles

**2. Projectile creation**

Size, damage, initial velocity, spread

**3. Projectile travel**

Speed, guidance, lifetime, movement behavior

**4. Collision**

Bounces, wall penetration, player collision

**5. Impact and resolution**

Damage, explosions, poison, knockback, status effects

Cards can modify one or several of these stages, and their effects accumulate.

**The result is a system where players aren't just upgrading their weapons; they're progressively engineering entirely new weapon behaviors.**

That's the defining appeal of ROUNDS: the underlying combat system stays relatively simple, but the combinations of modifications create increasingly unpredictable interactions.

*Sources for further reading:*

- [ROUNDS PC – Complete card list](https://gamefaqs.gamespot.com/pc/317272-rounds/faqs/81303?utm_source=chatgpt.com)
- [ROUNDS Wiki – All Cards](https://rounds.fandom.com/wiki/All_Cards?utm_source=chatgpt.com)
- [ROUNDS – Gameplay and mechanics overview](https://www.predygames.com/en/media/games/rounds/?utm_source=chatgpt.com)