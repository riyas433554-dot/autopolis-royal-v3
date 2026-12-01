extends SceneTree

func _initialize() -> void:
    call_deferred("_run")

func _run() -> void:
    var packed := load("res://scenes/Main.tscn") as PackedScene
    assert(packed != null, "Main scene must load")
    var instance := packed.instantiate()
    root.add_child(instance)
    await process_frame
    assert(instance.player != null, "Player must be created")
    assert(instance.crystals.size() == 5, "Five crystals must spawn")
    assert(instance.enemies.size() == 3, "Three drones must spawn")
    quit()
