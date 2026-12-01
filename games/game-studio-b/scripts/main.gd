extends Node2D

const PLAYER_SCRIPT := preload("res://scripts/player.gd")

var player: CharacterBody2D
var hud: Label
var message: Label
var coins: Array[Area2D] = []
var hazards: Array[Area2D] = []
var coin_count := 0
var health := 3
var damage_cooldown := 0.0
var finished := false

func _ready() -> void:
    _setup_input()
    _build_level()
    _build_player()
    _build_coins()
    _build_hazards()
    _build_hud()

func _process(delta: float) -> void:
    damage_cooldown = maxf(0.0, damage_cooldown - delta)
    if finished:
        if Input.is_action_just_pressed("restart"):
            get_tree().reload_current_scene()
        return
    _refresh_hud()
    if health <= 0:
        finished = true
        message.text = "RUN OVER\nTap RESTART or press R"
    elif coin_count >= 5:
        finished = true
        message.text = "LEVEL CLEAR!\nAll 5 neon coins collected\nTap RESTART or press R"

func _setup_input() -> void:
    _bind_key("move_left", KEY_A)
    _bind_key("move_left", KEY_LEFT)
    _bind_key("move_right", KEY_D)
    _bind_key("move_right", KEY_RIGHT)
    _bind_key("jump", KEY_SPACE)
    _bind_key("jump", KEY_W)
    _bind_key("attack", KEY_J)
    _bind_key("restart", KEY_R)

func _bind_key(action: String, keycode: int) -> void:
    if not InputMap.has_action(action):
        InputMap.add_action(action)
    var event := InputEventKey.new()
    event.physical_keycode = keycode
    InputMap.action_add_event(action, event)

func _polygon(parent: Node, points: PackedVector2Array, color: Color) -> Polygon2D:
    var polygon := Polygon2D.new()
    polygon.polygon = points
    polygon.color = color
    parent.add_child(polygon)
    return polygon

func _build_level() -> void:
    var background := Polygon2D.new()
    background.polygon = PackedVector2Array([Vector2(0, 0), Vector2(1280, 0), Vector2(1280, 720), Vector2(0, 720)])
    background.color = Color(0.035, 0.025, 0.11)
    add_child(background)

    for index in range(36):
        var star := Polygon2D.new()
        var x := float((index * 197) % 1260 + 10)
        var y := float((index * 83) % 440 + 10)
        star.polygon = PackedVector2Array([Vector2(-2, -2), Vector2(2, -2), Vector2(2, 2), Vector2(-2, 2)])
        star.position = Vector2(x, y)
        star.color = Color(0.3, 0.65, 1.0, 0.65)
        add_child(star)

    _create_platform(Vector2(640, 680), Vector2(1280, 80), Color(0.12, 0.18, 0.34))
    _create_platform(Vector2(260, 555), Vector2(220, 28), Color(0.12, 0.75, 0.85))
    _create_platform(Vector2(560, 465), Vector2(200, 28), Color(0.62, 0.25, 0.95))
    _create_platform(Vector2(850, 375), Vector2(220, 28), Color(0.12, 0.75, 0.85))
    _create_platform(Vector2(1080, 520), Vector2(170, 28), Color(0.62, 0.25, 0.95))

func _create_platform(center: Vector2, size: Vector2, color: Color) -> void:
    var body := StaticBody2D.new()
    body.position = center
    var shape := CollisionShape2D.new()
    var rectangle := RectangleShape2D.new()
    rectangle.size = size
    shape.shape = rectangle
    body.add_child(shape)
    _polygon(body, PackedVector2Array([
        Vector2(-size.x / 2, -size.y / 2),
        Vector2(size.x / 2, -size.y / 2),
        Vector2(size.x / 2, size.y / 2),
        Vector2(-size.x / 2, size.y / 2)
    ]), color)
    add_child(body)

func _build_player() -> void:
    player = CharacterBody2D.new()
    player.name = "Player"
    player.position = Vector2(80, 630)
    player.set_script(PLAYER_SCRIPT)

    var shape := CollisionShape2D.new()
    var rectangle := RectangleShape2D.new()
    rectangle.size = Vector2(38, 56)
    shape.shape = rectangle
    shape.position.y = -28
    player.add_child(shape)

    _polygon(player, PackedVector2Array([
        Vector2(-18, -54), Vector2(18, -54), Vector2(22, -10),
        Vector2(12, 0), Vector2(-12, 0), Vector2(-22, -10)
    ]), Color(0.2, 0.95, 1.0))
    _polygon(player, PackedVector2Array([
        Vector2(-10, -42), Vector2(10, -42), Vector2(10, -28), Vector2(-10, -28)
    ]), Color(0.95, 0.25, 0.75))
    player.attacked.connect(_on_player_attacked)
    add_child(player)

    var camera := Camera2D.new()
    camera.position = Vector2(0, -160)
    camera.zoom = Vector2(1.0, 1.0)
    player.add_child(camera)
    camera.enabled = true

func _build_coins() -> void:
    var positions := [Vector2(260, 500), Vector2(560, 410), Vector2(850, 320), Vector2(1080, 465), Vector2(1180, 610)]
    for index in range(positions.size()):
        var coin := Area2D.new()
        coin.name = "NeonCoin%d" % index
        coin.position = positions[index]
        var shape := CollisionShape2D.new()
        var circle := CircleShape2D.new()
        circle.radius = 24
        shape.shape = circle
        coin.add_child(shape)
        _polygon(coin, PackedVector2Array([
            Vector2(0, -22), Vector2(18, -10), Vector2(18, 10),
            Vector2(0, 22), Vector2(-18, 10), Vector2(-18, -10)
        ]), Color(1.0, 0.82, 0.2))
        coin.body_entered.connect(_on_coin_body_entered.bind(coin))
        add_child(coin)
        coins.append(coin)

func _build_hazards() -> void:
    var positions := [Vector2(450, 640), Vector2(760, 640), Vector2(980, 640)]
    for index in range(positions.size()):
        var hazard := Area2D.new()
        hazard.name = "LaserHazard%d" % index
        hazard.position = positions[index]
        var shape := CollisionShape2D.new()
        var rectangle := RectangleShape2D.new()
        rectangle.size = Vector2(62, 48)
        shape.shape = rectangle
        shape.position.y = -24
        hazard.add_child(shape)
        _polygon(hazard, PackedVector2Array([
            Vector2(-30, 0), Vector2(-18, -42), Vector2(-5, 0),
            Vector2(8, -42), Vector2(30, 0)
        ]), Color(1.0, 0.18, 0.35))
        hazard.body_entered.connect(_on_hazard_body_entered)
        add_child(hazard)
        hazards.append(hazard)

func _build_hud() -> void:
    var layer := CanvasLayer.new()
    add_child(layer)
    hud = Label.new()
    hud.position = Vector2(24, 18)
    hud.add_theme_font_size_override("font_size", 24)
    hud.add_theme_color_override("font_color", Color(0.9, 0.95, 1.0))
    layer.add_child(hud)

    message = Label.new()
    message.anchor_left = 0.5
    message.anchor_right = 0.5
    message.anchor_top = 0.35
    message.anchor_bottom = 0.35
    message.offset_left = -260
    message.offset_right = 260
    message.offset_top = -60
    message.offset_bottom = 80
    message.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
    message.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
    message.add_theme_font_size_override("font_size", 32)
    message.add_theme_color_override("font_color", Color(1.0, 0.9, 0.45))
    layer.add_child(message)

    _add_touch_button(layer, "◀", "move_left", Vector2(18, -150), Vector2(88, -80), false)
    _add_touch_button(layer, "▶", "move_right", Vector2(158, -150), Vector2(228, -80), false)
    _add_touch_button(layer, "JUMP", "jump", Vector2(-150, -125), Vector2(-38, -21), true)
    _add_touch_button(layer, "HIT", "attack", Vector2(-150, -190), Vector2(-38, -130), true)
    _add_touch_button(layer, "RESTART", "restart", Vector2(-140, -255), Vector2(-38, -195), true)
    _refresh_hud()

func _add_touch_button(layer: CanvasLayer, text_value: String, action: String, top_left: Vector2, bottom_right: Vector2, right_side: bool) -> void:
    var button := Button.new()
    button.text = text_value
    button.custom_minimum_size = bottom_right - top_left
    button.add_theme_font_size_override("font_size", 20)
    button.modulate = Color(0.8, 0.9, 1.0, 0.9)
    if right_side:
        button.anchor_left = 1.0
        button.anchor_right = 1.0
        button.offset_left = top_left.x
        button.offset_right = bottom_right.x
    else:
        button.anchor_left = 0.0
        button.anchor_right = 0.0
        button.offset_left = top_left.x
        button.offset_right = bottom_right.x
    button.anchor_top = 1.0
    button.anchor_bottom = 1.0
    button.offset_top = top_left.y
    button.offset_bottom = bottom_right.y
    button.button_down.connect(func(): Input.action_press(action))
    button.button_up.connect(func(): Input.action_release(action))
    layer.add_child(button)

func _on_coin_body_entered(body: Node2D, coin: Area2D) -> void:
    if body != player or not is_instance_valid(coin):
        return
    coin_count += 1
    coins.erase(coin)
    coin.queue_free()

func _on_hazard_body_entered(body: Node2D) -> void:
    if body != player or damage_cooldown > 0.0 or finished:
        return
    damage_cooldown = 1.0
    health -= 1
    player.velocity.y = -300.0
    player.position.x = maxf(40.0, player.position.x - 70.0)

func _on_player_attacked() -> void:
    for hazard in hazards:
        if is_instance_valid(hazard) and player.global_position.distance_to(hazard.global_position) < 100.0:
            hazards.erase(hazard)
            hazard.queue_free()
            break

func _refresh_hud() -> void:
    if is_instance_valid(hud):
        hud.text = "NEON COINS  %d / 5     HP  %d\nA/D or arrows move   •   Space/W jump   •   J hit" % [coin_count, health]
